<script setup lang="ts">
import { LIMITS, parseDemoRequest, type DemoField, type FieldError } from '#shared/demo-request'

const { t, tm } = useI18n()
const localePath = useLocalePath()

useSeoMeta({
  title: () => t('demo.meta.title'),
  description: () => t('demo.meta.description'),
})

type State = 'idle' | 'sending' | 'sent' | 'failed'
const state = ref<State>('idle')
const errors = ref<Partial<Record<DemoField, FieldError>>>({})
const startedAt = ref('')

onMounted(() => {
  startedAt.value = String(Date.now())
})

const message = (error: FieldError | undefined) => t(`demo.errors.${error ?? 'required'}`)
const label = (field: DemoField) => t(`demo.labels.${field}`)

async function submit(event: Event) {
  const form = event.target as HTMLFormElement
  const data = new FormData(form)
  // the page checks only the fields: the anti-spam checks are the function's
  const fields = { ...Object.fromEntries(data.entries()), website: '', startedAt: '1' }
  const parsed = parseDemoRequest(fields, Date.now())
  if (!parsed.ok && parsed.reason === 'invalid') {
    errors.value = parsed.errors
    await nextTick()
    form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    return
  }
  errors.value = {}
  state.value = 'sending'
  try {
    const res = await fetch(form.action, {
      method: 'POST',
      // urlencoded like the no-JS post, so the function reads one format
      body: new URLSearchParams([...data.entries()].map(([k, v]) => [k, String(v)])),
      headers: { accept: 'application/json' },
    })
    const body = (await res.json()) as { ok: boolean; errors?: typeof errors.value }
    if (body.ok) {
      state.value = 'sent'
      await nextTick()
      document.getElementById('inviata')?.focus()
    } else if (body.errors && Object.keys(body.errors).length > 0) {
      errors.value = body.errors
      state.value = 'idle'
    } else {
      state.value = 'failed'
    }
  } catch {
    state.value = 'failed'
  }
}

function describedBy(field: DemoField, hint?: boolean) {
  const ids = [errors.value[field] ? `${field}-errore` : '', hint ? `${field}-aiuto` : '']
  return ids.filter(Boolean).join(' ') || undefined
}
</script>

<template>
  <main id="contenuto" class="demo wrap">
    <div class="demo-intro">
      <h1>{{ t('demo.title') }}</h1>
      <p class="lead">{{ t('demo.lead') }}</p>
      <ul class="demo-points">
        <li v-for="(_, i) in tm('demo.points')" :key="i">
          <SiteIcon name="check" />{{ t(`demo.points.${i}`) }}
        </li>
      </ul>
    </div>

    <section
      v-if="state === 'sent'"
      id="inviata"
      class="demo-card sent"
      tabindex="-1"
      aria-labelledby="inviata-titolo"
    >
      <SiteIcon name="circle-check" class="sent-mark" />
      <h2 id="inviata-titolo">{{ t('demo.sent.title') }}</h2>
      <p class="muted">{{ t('demo.sent.text') }}</p>
      <NuxtLink :to="localePath('/')" class="btn btn-outline">{{ t('demo.sent.back') }}</NuxtLink>
    </section>

    <form
      v-else
      class="demo-card"
      action="/api/richiesta-demo"
      method="post"
      novalidate
      :aria-busy="state === 'sending'"
      @submit.prevent="submit"
    >
      <div class="demo-fields">
        <p v-if="state === 'failed'" class="form-alert" role="alert">
          <SiteIcon name="circle-alert" />{{ t('demo.failed') }}
        </p>

        <div class="field-row">
          <div v-for="field in ['name', 'agency'] as const" :key="field" class="field">
            <label :for="field">{{ label(field) }}</label>
            <input
              :id="field"
              :name="field"
              type="text"
              required
              :maxlength="LIMITS[field]"
              :autocomplete="field === 'name' ? 'name' : 'organization'"
              :aria-invalid="errors[field] ? 'true' : undefined"
              :aria-describedby="describedBy(field)"
            />
            <p v-if="errors[field]" :id="`${field}-errore`" class="field-error">
              {{ message(errors[field]) }}
            </p>
          </div>
        </div>

        <div class="field">
          <label for="email">{{ label('email') }}</label>
          <input
            id="email"
            name="email"
            type="email"
            required
            :maxlength="LIMITS.email"
            autocomplete="email"
            inputmode="email"
            :aria-invalid="errors.email ? 'true' : undefined"
            :aria-describedby="describedBy('email')"
          />
          <p v-if="errors.email" id="email-errore" class="field-error">
            {{ message(errors.email) }}
          </p>
        </div>

        <div class="field-row">
          <div class="field">
            <label for="phone"
              >{{ label('phone') }} <span class="optional">{{ t('demo.optional') }}</span></label
            >
            <input
              id="phone"
              name="phone"
              type="tel"
              :maxlength="LIMITS.phone"
              autocomplete="tel"
            />
          </div>
          <div class="field">
            <label for="clients"
              >{{ label('clients') }} <span class="optional">{{ t('demo.optional') }}</span></label
            >
            <span class="select">
              <select id="clients" name="clients">
                <option value="">{{ t('demo.choose') }}</option>
                <option v-for="(_, i) in tm('demo.clientsOptions')" :key="i">
                  {{ t(`demo.clientsOptions.${i}`) }}
                </option>
              </select>
              <SiteIcon name="chevron-down" />
            </span>
          </div>
        </div>

        <div class="field">
          <label for="message"
            >{{ label('message') }} <span class="optional">{{ t('demo.optional') }}</span></label
          >
          <p id="message-aiuto" class="field-hint">{{ t('demo.messageHint') }}</p>
          <textarea
            id="message"
            name="message"
            rows="4"
            :maxlength="LIMITS.message"
            :aria-invalid="errors.message ? 'true' : undefined"
            :aria-describedby="describedBy('message', true)"
          />
          <p v-if="errors.message" id="message-errore" class="field-error">
            {{ message(errors.message) }}
          </p>
        </div>

        <!-- people never see this field; bots fill it -->
        <div class="trap" aria-hidden="true">
          <label for="website">{{ t('demo.trapLabel') }}</label>
          <input id="website" name="website" type="text" tabindex="-1" autocomplete="off" />
        </div>
        <input type="hidden" name="startedAt" :value="startedAt" />
      </div>

      <div class="form-foot">
        <i18n-t keypath="demo.privacyNote" tag="p" class="field-hint" scope="global">
          <template #link>
            <NuxtLink :to="`${localePath('/privacy')}#demo`">{{ t('demo.privacyLink') }}</NuxtLink>
          </template>
        </i18n-t>
        <button type="submit" class="btn btn-primary" :disabled="state === 'sending'">
          {{ state === 'sending' ? t('demo.sending') : t('demo.submit') }}
        </button>
      </div>
    </form>
  </main>
</template>
