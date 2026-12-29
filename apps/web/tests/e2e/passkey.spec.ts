import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { secretOf, totpCode } from '@app/infrastructure/testing'
import {
  adminQuery,
  E2E_PASSWORD,
  inviteLink,
  newMember,
  newPerson,
  ownAddress,
  signIn,
  signInFromPage,
} from './support/people.ts'
import { addVirtualAuthenticator } from './support/virtual-authenticator.ts'

// The virtual authenticator is a DevTools feature: every project here runs Chromium.
test.skip(({ browserName }) => browserName !== 'chromium', 'virtual authenticator needs Chromium')

test.use({ baseURL: process.env.E2E_BASE_URL })

test.beforeEach(({ baseURL }) => {
  test.skip(!baseURL || !process.env.E2E_DATABASE_URL, 'e2e server not available')
})

const sessionsOf = (userId: string) =>
  adminQuery<{ id: string; reauthenticated_at: Date | null; auth_method: string }>(
    'select id, reauthenticated_at, auth_method from sessions where user_id = $1',
    [userId],
  )

/** The person closes the passkey window once: the next `create` is refused like a cancel. */
async function cancelNextPasskey(page: Page) {
  await page.evaluate(() => {
    const original = navigator.credentials.create.bind(navigator.credentials)
    navigator.credentials.create = () => {
      navigator.credentials.create = original
      return Promise.reject(new DOMException('closed by the person', 'NotAllowedError'))
    }
  })
}

const inviteOf = (email: string) =>
  adminQuery<{ used_at: Date | null; user_id: string | null }>(
    `select i.used_at, u.id as user_id from invites i left join users u on u.email = i.email
     where i.email = $1`,
    [email],
  )

/** The passkeys live in a dialog opened from the «Passkey» row of Sicurezza. */
async function openPasskeys(page: Page) {
  await page.getByRole('button', { name: 'Gestisci le passkey' }).click()
  return page.getByRole('dialog', { name: 'Passkey' })
}

/** The authenticator app lives in a dialog opened from its row of Sicurezza. */
async function openTotp(page: Page) {
  // «Attiva» when it is off, «Gestisci» when it is on
  await page.getByRole('button', { name: /^(Attiva|Gestisci) l'app di autenticazione$/ }).click()
  return page.getByRole('dialog', { name: 'App di autenticazione' })
}

async function addPasskey(page: Page) {
  const passkeys = await openPasskeys(page)
  await passkeys.getByRole('button', { name: 'Aggiungi passkey' }).click()
  await expect(passkeys.getByRole('status')).toHaveText('Passkey aggiunta.')
  return passkeys
}

test('passkey added from the security page is audited and mailed, renamed and removed', async ({
  page,
}) => {
  const person = await newMember()
  await addVirtualAuthenticator(page)
  await signIn(page.request, person)
  await page.goto('/account/sicurezza')
  const passkeys = await openPasskeys(page)
  await expect(passkeys.getByText('Non hai ancora aggiunto passkey.')).toBeVisible()

  await passkeys.getByRole('button', { name: 'Aggiungi passkey' }).click()
  await expect(passkeys.getByRole('status')).toHaveText('Passkey aggiunta.')
  const list = passkeys.getByRole('list', { name: 'Passkey' })
  await expect(list.getByRole('listitem').filter({ hasText: 'Passkey' })).toHaveCount(1)
  const audit = await adminQuery<{ action: string }>(
    'select action from audit_log where actor_id = $1',
    [person.userId],
  )
  expect(audit.map((a) => a.action)).toContain('auth.passkey_added')
  const mails = await adminQuery<{ kind: string }>(
    `select data->>'kind' as kind from pgboss.job
     where name = 'identity.security_email' and data->>'userId' = $1`,
    [person.userId],
  )
  expect(mails.map((m) => m.kind)).toContain('passkey_added')

  await list.getByRole('button', { name: 'Azioni per Passkey' }).click()
  await page.getByRole('menuitem', { name: 'Rinomina' }).click()
  await passkeys.getByRole('textbox', { name: 'Nome della passkey' }).fill('Portatile')
  await passkeys.getByRole('button', { name: 'Salva' }).click()
  await expect(passkeys.getByRole('status')).toHaveText('Nome salvato.')
  await expect(list.getByText('Portatile')).toBeVisible()

  // removing weakens the account: the panel asks the password again first
  const remove = async () => {
    await list.getByRole('button', { name: 'Azioni per Portatile' }).click()
    await page.getByRole('menuitem', { name: 'Elimina' }).click()
  }
  await remove()
  const dialog = page.getByRole('dialog', { name: 'Conferma che sei tu' })
  await expect(dialog).toBeVisible()
  // nothing is removed, and nothing says so, until the person confirms
  await expect(passkeys.getByRole('status')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(passkeys.getByRole('status')).toHaveCount(0)
  await expect(passkeys.getByRole('alert')).toHaveCount(0)
  expect(
    await adminQuery('select id from passkeys where user_id = $1', [person.userId]),
  ).toHaveLength(1)

  await remove()
  await dialog.getByLabel('Password').fill(E2E_PASSWORD)
  await dialog.getByRole('button', { name: 'Conferma' }).click()
  await expect(passkeys.getByRole('status')).toHaveText('Passkey eliminata.')
  await expect(passkeys.getByText('Non hai ancora aggiunto passkey.')).toBeVisible()
  expect(
    await adminQuery('select id from passkeys where user_id = $1', [person.userId]),
  ).toHaveLength(0)
})

// security review 1.0, 1.1: a new way in needs a recent sign-in or confirmation
test('adding a passkey to a session signed in a while ago asks who you are first', async ({
  page,
}) => {
  const person = await newMember()
  await addVirtualAuthenticator(page)
  await signIn(page.request, person)
  await adminQuery(
    "update sessions set created_at = now() - interval '1 hour', reauthenticated_at = null where user_id = $1",
    [person.userId],
  )
  await page.goto('/account/sicurezza')
  const passkeys = await openPasskeys(page)
  await passkeys.getByRole('button', { name: 'Aggiungi passkey' }).click()
  const dialog = page.getByRole('dialog', { name: 'Conferma che sei tu' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Password').fill(E2E_PASSWORD)
  await dialog.getByRole('button', { name: 'Conferma' }).click()
  await expect(passkeys.getByRole('status')).toHaveText('Passkey aggiunta.')
  expect(
    await adminQuery('select id from passkeys where user_id = $1', [person.userId]),
  ).toHaveLength(1)
})

test('passkey reauth replaces the session with a reauthenticated one', async ({ page }) => {
  const person = await newMember()
  await addVirtualAuthenticator(page)
  await signIn(page.request, person)
  await page.goto('/account/sicurezza')
  const passkeys = await addPasskey(page)
  const before = await sessionsOf(person.userId)
  expect(before).toHaveLength(1)
  expect(before[0]?.reauthenticated_at).toBeNull()

  await passkeys.getByRole('button', { name: /^Azioni per / }).click()
  await page.getByRole('menuitem', { name: 'Elimina' }).click()
  await page
    .getByRole('dialog', { name: 'Conferma che sei tu' })
    .getByRole('button', { name: 'Usa una passkey' })
    .click()
  await expect(passkeys.getByRole('status')).toHaveText('Passkey eliminata.')

  const after = await sessionsOf(person.userId)
  expect(after).toHaveLength(1)
  expect(after[0]?.id).not.toBe(before[0]?.id)
  expect(after[0]?.reauthenticated_at).not.toBeNull()
  expect(after[0]?.auth_method).toBe('passkey')
})

test('an owner cannot turn off the only second factor, and the panel says why', async ({
  page,
}) => {
  const person = await newMember()
  await signIn(page.request, person)
  await ownAddress(page)
  await page.goto('/account/sicurezza')

  // the authenticator app, set up from the page as a person would
  let totp = await openTotp(page)
  await totp.getByLabel('Password attuale').fill(E2E_PASSWORD)
  await totp.getByRole('button', { name: "Attiva l'app di autenticazione" }).click()
  await expect(totp.getByRole('img', { name: "QR code da inquadrare con l'app" })).toBeVisible()
  const secret = (await totp.getByLabel("Chiave da scrivere nell'app").innerText()).replace(
    /\s/g,
    '',
  )
  await totp.getByRole('textbox', { name: 'Codice di 6 cifre' }).fill(totpCode(secret))
  await totp.getByRole('button', { name: 'Verifica e attiva' }).click()
  await expect(
    totp.getByRole('list', { name: 'Codici di recupero' }).getByRole('listitem'),
  ).toHaveCount(10)
  await totp.getByRole('button', { name: 'Li ho salvati' }).click()
  await expect(totp).toBeHidden()
  await expect(page.getByRole('button', { name: "Gestisci l'app di autenticazione" })).toHaveText(
    'Gestisci',
  )

  // new codes: the password typed in the confirmation dialog is the one the call needs
  await page.getByRole('button', { name: 'Nuovi codici' }).click()
  totp = page.getByRole('dialog', { name: 'Nuovi codici di recupero' })
  await totp.getByRole('button', { name: 'Crea i codici' }).click()
  const dialog = page.getByRole('dialog', { name: 'Conferma che sei tu' })
  await dialog.getByLabel('Password').fill(E2E_PASSWORD)
  await dialog.getByRole('button', { name: 'Conferma' }).click()
  await expect(
    totp.getByRole('list', { name: 'Codici di recupero' }).getByRole('listitem'),
  ).toHaveCount(10)
  await totp.getByRole('button', { name: 'Li ho salvati' }).click()

  // now the person becomes the owner: the role requires a second factor
  await adminQuery("update organization_members set role = 'owner' where user_id = $1", [
    person.userId,
  ])
  await page.reload()
  totp = await openTotp(page)
  const disable = totp.getByRole('button', { name: 'Disattiva' })
  await expect(disable).toBeDisabled()
  await expect(
    totp.getByText('La verifica in due passaggi è obbligatoria per il tuo ruolo'),
  ).toBeVisible()
  // the server says no as well, even with a fresh confirmation
  const origin = new URL(process.env.E2E_BASE_URL ?? '').origin
  const headers = { origin, 'x-app-request': '1' }
  expect(
    (
      await page.request.post('/api/v1/auth/reauth', { headers, data: { password: E2E_PASSWORD } })
    ).status(),
  ).toBe(200)
  const res = await page.request.post('/api/auth/two-factor/disable', {
    headers,
    data: { password: E2E_PASSWORD },
  })
  expect(res.status()).toBe(403)
})

test('activation with a passkey signs in with that passkey', async ({ page }) => {
  await addVirtualAuthenticator(page)
  await ownAddress(page)
  const email = `pk-${randomUUID().slice(0, 8)}@example.test`
  const { path, organizationSlug } = await inviteLink(email, 'admin')
  await page.goto(path)
  await page.getByLabel('Nome e cognome').fill('Pia Chiave')
  await expect(page.getByRole('radio', { name: /^Passkey/ })).toBeChecked()
  await page.getByRole('button', { name: "Attiva l'account" }).click()
  // an admin with only this passkey is offered a backup first
  await page.getByRole('button', { name: 'Più tardi' }).click()
  await expect(page).toHaveURL(new RegExp(`/${organizationSlug}$`))
  const [user] = await adminQuery<{ id: string }>('select id from users where email = $1', [email])
  const sessions = await sessionsOf(user?.id ?? '')
  expect(sessions.map((s) => s.auth_method)).toEqual(['passkey'])
})

test('passkey is proposed after password sign-in, then signs in without password', async ({
  page,
}) => {
  await addVirtualAuthenticator(page)
  await ownAddress(page)
  const person = await newMember()
  await signInFromPage(page, person)
  await page.getByRole('button', { name: 'Crea una passkey' }).click()
  await expect(page).toHaveURL(new RegExp(`/${person.organizationSlug}$`))
  await page.context().clearCookies()
  await page.goto('/accedi')
  await page.getByRole('button', { name: 'Accedi con una passkey' }).click()
  await expect(page).toHaveURL(new RegExp(`/${person.organizationSlug}$`))
  expect((await sessionsOf(person.userId)).map((s) => s.auth_method)).toContain('passkey')
})

test('admin with a passkey who signs in with the password is told to use the passkey', async ({
  page,
  browser,
  baseURL,
}) => {
  await addVirtualAuthenticator(page)
  await ownAddress(page)
  const person = await newPerson('Ada Admin', 'admin')
  // the first passkey of an admin, set up right after the password sign-in
  await signIn(page.request, person)
  await page.goto('/accedi/secondo-fattore')
  await page.getByRole('button', { name: 'Crea una passkey' }).click()
  await page.getByRole('button', { name: 'Più tardi' }).click()
  await expect(page).toHaveURL(new RegExp(`/${person.organizationSlug}$`))

  // another browser, without the passkey (here it would sign in from the email field)
  const other = await browser.newContext({ baseURL: baseURL ?? '' })
  try {
    const elsewhere = await other.newPage()
    await ownAddress(elsewhere)
    await signInFromPage(elsewhere, person)
    await expect(elsewhere).toHaveURL(/\/accedi\/secondo-fattore$/)
    await expect(elsewhere.getByText('esci e accedi con quella')).toBeVisible()
    await expect(elsewhere.getByRole('button', { name: 'Crea una passkey' })).toHaveCount(0)
  } finally {
    await other.close()
  }
})

test('an admin whose only factor is a passkey is offered a backup until there is one', async ({
  page,
}) => {
  await addVirtualAuthenticator(page)
  await ownAddress(page)
  const person = await newPerson('Bea Riserva', 'admin')
  await signIn(page.request, person)
  await page.goto('/accedi/secondo-fattore')
  await page.getByRole('button', { name: 'Crea una passkey' }).click()
  await expect(page.getByRole('heading', { name: 'Aggiungi un modo di riserva' })).toBeVisible()
  await page.getByRole('button', { name: 'Aggiungilo ora' }).click()
  await expect(page).toHaveURL(/\/account\/sicurezza$/)
  const warning = page.locator('[data-only-passkey]')
  await expect(warning).toBeVisible()

  const totp = await openTotp(page)
  await totp.getByLabel('Password attuale').fill(E2E_PASSWORD)
  await totp.getByRole('button', { name: "Attiva l'app di autenticazione" }).click()
  const secret = (await totp.getByLabel("Chiave da scrivere nell'app").innerText()).replace(
    /\s/g,
    '',
  )
  await totp.getByRole('textbox', { name: 'Codice di 6 cifre' }).fill(totpCode(secret))
  await totp.getByRole('button', { name: 'Verifica e attiva' }).click()
  await totp.getByRole('button', { name: 'Li ho salvati' }).click()
  await expect(warning).toHaveCount(0)
})

test('a passkey cancelled at activation can be tried again, then signs in alone', async ({
  page,
}) => {
  await addVirtualAuthenticator(page)
  await ownAddress(page)
  const email = `pk-${randomUUID().slice(0, 8)}@example.test`
  const { path, organizationSlug } = await inviteLink(email, 'admin')
  await page.goto(path)
  await page.getByLabel('Nome e cognome').fill('Rita Riprova')
  await cancelNextPasskey(page)
  await page.getByRole('button', { name: "Attiva l'account" }).click()
  await expect(page.getByRole('heading', { name: 'Scegli come accedere' })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('annullata')
  expect((await inviteOf(email))[0]?.used_at).toBeNull()

  await page.getByRole('button', { name: 'Riprova la passkey' }).click()
  await page.getByRole('button', { name: 'Più tardi' }).click()
  await expect(page).toHaveURL(new RegExp(`/${organizationSlug}$`))
  expect((await inviteOf(email))[0]?.used_at).not.toBeNull()

  // leaving and coming back takes the passkey alone
  await page.context().clearCookies()
  await page.goto('/accedi')
  await page.getByRole('button', { name: 'Accedi con una passkey' }).click()
  await expect(page).toHaveURL(new RegExp(`/${organizationSlug}$`))
})

test('a passkey cancelled, then a reload, asks for a way to sign in before the app', async ({
  page,
}) => {
  await addVirtualAuthenticator(page)
  await ownAddress(page)
  const email = `pk-${randomUUID().slice(0, 8)}@example.test`
  const { path, organizationSlug } = await inviteLink(email, 'admin')
  await page.goto(path)
  await page.getByLabel('Nome e cognome').fill('Rino Ricarica')
  await cancelNextPasskey(page)
  await page.getByRole('button', { name: "Attiva l'account" }).click()
  await expect(page.getByRole('heading', { name: 'Scegli come accedere' })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Scegli come accedere' })).toBeVisible()
  await expect(page.getByLabel('Password attuale')).toHaveCount(0)
  await page.getByRole('button', { name: 'Usa una password' }).click()
  await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD)
  await page.getByRole('button', { name: 'Salva la password' }).click()

  // only now the authenticator app, without asking the password again
  const link = await page
    .getByRole('link', { name: "Apri nell'app di autenticazione" })
    .getAttribute('href')
  await page.getByLabel('Codice di 6 cifre').fill(totpCode(secretOf(link ?? '')))
  await page.getByRole('button', { name: 'Verifica e attiva' }).click()
  await page.getByRole('button', { name: 'Li ho salvati' }).click()
  await expect(page).toHaveURL(new RegExp(`/${organizationSlug}$`))
  const [invite] = await inviteOf(email)
  expect(invite?.used_at).not.toBeNull()
  const passwords = await adminQuery<{ n: string }>(
    `select count(*) as n from accounts where user_id = $1 and password is not null`,
    [invite?.user_id],
  )
  expect(passwords[0]?.n).toBe('1')
})

test('with passkeys only, the authenticator app asks no password', async ({ page }) => {
  await addVirtualAuthenticator(page)
  await ownAddress(page)
  const email = `pk-${randomUUID().slice(0, 8)}@example.test`
  const { path, organizationSlug } = await inviteLink(email, 'member')
  await page.goto(path)
  await page.getByLabel('Nome e cognome').fill('Sara Solochiave')
  await page.getByRole('button', { name: "Attiva l'account" }).click()
  await expect(page).toHaveURL(new RegExp(`/${organizationSlug}$`))
  await page.goto('/account/sicurezza')
  const totp = await openTotp(page)
  await expect(totp.getByRole('button', { name: "Attiva l'app di autenticazione" })).toBeVisible()
  await expect(totp.getByLabel('Password attuale')).toHaveCount(0)
  await totp.getByRole('button', { name: "Attiva l'app di autenticazione" }).click()
  await expect(totp.getByLabel('Codice di 6 cifre')).toBeVisible()
})

test('with passkeys only, a first password is set without a current one', async ({ page }) => {
  await addVirtualAuthenticator(page)
  await ownAddress(page)
  const email = `pk-${randomUUID().slice(0, 8)}@example.test`
  const { path, organizationSlug } = await inviteLink(email, 'member')
  await page.goto(path)
  await page.getByLabel('Nome e cognome').fill('Paolo Primapassword')
  await page.getByRole('button', { name: "Attiva l'account" }).click()
  await expect(page).toHaveURL(new RegExp(`/${organizationSlug}$`))
  await page.goto('/account/sicurezza')
  await page.getByRole('button', { name: 'Imposta', exact: true }).click()
  const password = page.getByRole('dialog', { name: 'Imposta la password' })
  await expect(password.getByLabel('Password attuale')).toHaveCount(0)
  // the test server sends email: the notice is promised
  await expect(
    password.getByText('Ti avvisiamo via email a ogni cambio della password.'),
  ).toBeVisible()
  await password.getByLabel('Nuova password').fill(E2E_PASSWORD)
  await password.getByRole('button', { name: 'Imposta la password' }).click()
  // the passkey sign-in of the activation is the recent confirmation the server asks for
  await expect(password).toBeHidden()
  await expect(page.getByRole('region', { name: 'Accesso' }).getByRole('status')).toHaveText(
    'Password impostata: ora puoi accedere anche con email e password.',
  )
  // the form now changes it, with the current one
  await page.getByRole('button', { name: 'Cambia', exact: true }).click()
  await expect(
    page.getByRole('dialog', { name: 'Cambia password' }).getByLabel('Password attuale'),
  ).toBeVisible()
  await signIn(page.request, { userId: '', email, name: '', organizationSlug })
})

test('a passkey cancelled and the link expired: the second factor page asks a password first', async ({
  page,
}) => {
  await addVirtualAuthenticator(page)
  await ownAddress(page)
  const email = `pk-${randomUUID().slice(0, 8)}@example.test`
  const { path } = await inviteLink(email, 'admin')
  await page.goto(path)
  await page.getByLabel('Nome e cognome').fill('Elsa Scaduta')
  await cancelNextPasskey(page)
  await page.getByRole('button', { name: "Attiva l'account" }).click()
  await expect(page.getByRole('heading', { name: 'Scegli come accedere' })).toBeVisible()
  await adminQuery("update invites set expires_at = now() - interval '1 minute' where email = $1", [
    email,
  ])

  await page.goto('/accedi/secondo-fattore')
  await expect(page.getByRole('button', { name: "Usa l'app di autenticazione" })).toHaveCount(0)
  // the app is not offered, and the text does not offer it either
  await expect(page.getByText('ma non hai ancora un modo per entrare')).toBeVisible()
  await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD)
  await page.getByRole('button', { name: 'Salva la password' }).click()
  // with a password the authenticator app can follow
  await page.getByRole('button', { name: "Usa l'app di autenticazione" }).click()
  await expect(page.getByLabel('Codice di 6 cifre')).toBeVisible()
})

/**
 * Bitwarden on Brave (prova 0.20.0, punto 19): it answers in the browser's place, never closes
 * the email field's request, and refuses the button's first request at once with an error of its
 * own, not a DOMException of the page. `always`: every request of the button is refused.
 */
async function passwordManagerInTheWay(page: Page, always: boolean) {
  await page.addInitScript((refuseEvery) => {
    const original = navigator.credentials.get.bind(navigator.credentials)
    let refused = false
    navigator.credentials.get = (options) => {
      if (options?.mediation === 'conditional') return new Promise(() => undefined)
      if (refuseEvery) return Promise.reject(new Error('extension failed'))
      if (!refused) {
        refused = true
        return Promise.reject(
          Object.assign(new Error('request pending'), { name: 'NotAllowedError' }),
        )
      }
      return original(options)
    }
  }, always)
}

/** A member with a passkey on this page's authenticator, signed out. */
async function memberWithPasskey(page: Page) {
  await addVirtualAuthenticator(page)
  await ownAddress(page)
  const person = await newMember()
  await signInFromPage(page, person)
  await page.getByRole('button', { name: 'Crea una passkey' }).click()
  await expect(page).toHaveURL(new RegExp(`/${person.organizationSlug}$`))
  await page.context().clearCookies()
  return person
}

test('the passkey button signs in even when a password manager holds the suggestion', async ({
  page,
}) => {
  const person = await memberWithPasskey(page)
  await passwordManagerInTheWay(page, false)
  await page.goto('/accedi')
  await page.getByRole('button', { name: 'Accedi con una passkey' }).click()
  await expect(page).toHaveURL(new RegExp(`/${person.organizationSlug}$`))
})

test('a passkey refused by the browser says so with a code to pass on', async ({ page }) => {
  await memberWithPasskey(page)
  await passwordManagerInTheWay(page, true)
  await page.goto('/accedi')
  await page.getByRole('button', { name: 'Accedi con una passkey' }).click()
  await expect(page.getByText('La passkey non si è aperta.')).toContainText('Codice: Error')
  await expect(page.getByRole('button', { name: 'Accedi con una passkey' })).toBeEnabled()
})
