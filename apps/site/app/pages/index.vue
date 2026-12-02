<script setup lang="ts">
import type { Feature } from '~/features'

const { t, tm } = useI18n()
const localePath = useLocalePath()

useSeoMeta({
  title: () => t('home.meta.title'),
  description: () => t('home.meta.description'),
  ogTitle: () => t('home.meta.title'),
  ogDescription: () => t('home.meta.ogDescription'),
  ogType: 'website',
})

// Structured data for search engines (spec §14.5): who makes Feedway and what it is. No price
// and no ratings: there are none to publish yet.
const { siteUrl } = useRuntimeConfig().public
useHead(() => ({
  script: [
    {
      type: 'application/ld+json',
      innerHTML: JSON.stringify({
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'Organization',
            '@id': `${siteUrl}/#organization`,
            name: 'Feedway',
            url: `${siteUrl}/`,
            logo: `${siteUrl}/brand/apple-touch-icon.png`,
          },
          {
            '@type': 'SoftwareApplication',
            name: 'Feedway',
            url: `${siteUrl}/`,
            applicationCategory: 'BusinessApplication',
            operatingSystem: 'Web',
            inLanguage: 'it',
            description: t('home.meta.schemaDescription'),
            publisher: { '@id': `${siteUrl}/#organization` },
          },
        ],
      }),
    },
  ],
}))

// The texts are in i18n/locales: here only what is not text (ids, pictures, features).
interface Tab {
  id: string
  shot: string
  /** The tab's main feature: while it has not shipped, the title carries «In arrivo». */
  feature?: Feature
  /** One entry per item of `home.product.tabs.<id>.items`: its feature, if it has one. */
  items: (Feature | undefined)[]
}

const TABS: readonly Tab[] = [
  {
    id: 'pianifica',
    shot: 'piano',
    feature: 'editorialPlan',
    items: ['editorialPlan', 'calendar', undefined, undefined, 'calendarSync'],
  },
  { id: 'produci', shot: 'libreria', items: [undefined, 'shootings', 'clientUploads'] },
  { id: 'pubblica', shot: 'editor', items: [undefined, undefined, undefined, undefined] },
  { id: 'coordina', shot: 'attivita', feature: 'tasks', items: [undefined, 'tasks', 'notes'] },
  {
    id: 'avvisi',
    shot: 'notifiche',
    feature: 'notifications',
    items: ['notifications', 'dailyDigest', 'pushNotifications'],
  },
  { id: 'misura', shot: 'statistiche', feature: 'stats', items: ['stats', 'reports', 'bestTime'] },
]

const TOOLS = [
  ['chat', 'message-square', '--x:-34%;--y:-38%;--r:-4deg'],
  ['folders', 'folder-open', '--x:30%;--y:-42%;--r:3deg'],
  ['hours', 'sheet', '--x:-42%;--y:-2%;--r:2deg'],
  ['email', 'mail', '--x:40%;--y:2%;--r:-3deg'],
  ['notes', 'sticky-note', '--x:-30%;--y:38%;--r:-2deg'],
  ['meta', 'send', '--x:32%;--y:40%;--r:4deg'],
] as const

const CLIENT_CHECKS = [
  ['link', 'clientLink'],
  ['printer', 'clientPrint'],
  ['palette', 'agencyBrand'],
  ['thumbs-up', 'clientApproval'],
  ['upload', 'clientUploads'],
] as const
const CHAT_CHECKS = ['message-square', 'calendar-plus', 'shield', 'key-round'] as const
const TIMELINE = ['11:58', '12:00', '12:01', '12:01'] as const
const OUTCOMES = ['bad', 'warn'] as const
const CONFIRMED = [
  ['instagram', 'Forno Luce Centro'],
  ['facebook', 'Forno Luce Centro'],
  ['instagram', 'Forno Luce Nord'],
  ['facebook', 'Forno Luce Nord'],
] as const
const TRUST = ['plug', 'key-round', 'scroll-text', 'shield', 'lock', 'database'] as const

// Tabs: click, or arrow keys / Home / End on the tab list (WAI-ARIA tabs pattern).
const active = ref(0)
const tabButtons = ref<HTMLButtonElement[]>([])
function selectTab(i: number, focus = false) {
  active.value = (i + TABS.length) % TABS.length
  if (focus) tabButtons.value[active.value]?.focus()
}
function onTabKey(e: KeyboardEvent) {
  const moves: Record<string, number> = {
    ArrowRight: active.value + 1,
    ArrowLeft: active.value - 1,
    Home: 0,
    End: TABS.length - 1,
  }
  const next = moves[e.key]
  if (next === undefined) return
  e.preventDefault()
  selectTab(next, true)
}

// Motion and the 3D scene load after the first paint, only on this page (ADR 023).
const root = ref<HTMLElement>()
const hero = ref<HTMLElement>()
const canvas = ref<HTMLCanvasElement>()
const noWebgl = ref(false)
// without JavaScript every tab panel stays visible: the page is complete (ADR 023)
const hydrated = ref(false)
const stops: (() => void)[] = []
let unmounted = false

onMounted(async () => {
  hydrated.value = true
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  let modules
  try {
    modules = await Promise.all([import('~/landing/motion'), import('~/landing/hero-scene')])
  } catch {
    // a chunk that does not arrive leaves the still picture and the sections as they are
    noWebgl.value = true
    return
  }
  const [{ gsap, ScrollTrigger, startSectionMotion }, scene] = modules
  if (unmounted || !root.value || !hero.value || !canvas.value) return
  stops.push(startSectionMotion(root.value))
  if (!scene.webglAvailable()) {
    noWebgl.value = true
    return
  }
  try {
    const stop = await scene.startHeroScene({
      canvas: canvas.value,
      hero: hero.value,
      steps: [...hero.value.querySelectorAll<HTMLElement>('.steps li')],
      reduce,
      gsap,
      ScrollTrigger,
    })
    if (unmounted) stop()
    else stops.push(stop)
  } catch {
    // the picture behind the canvas stays: the page is complete without the scene
    noWebgl.value = true
  }
})
onBeforeUnmount(() => {
  unmounted = true
  for (const stop of stops.splice(0)) stop()
})
</script>

<template>
  <main id="contenuto" ref="root" class="landing" :class="{ 'no-webgl': noWebgl }">
    <section ref="hero" class="hero hero-a" aria-labelledby="hero-title">
      <div class="wrap hero-grid">
        <div class="hero-copy">
          <h1 id="hero-title">{{ t('home.hero.title') }}</h1>
          <p class="lead">{{ t('home.hero.lead') }}</p>
          <div class="cta">
            <NuxtLink class="btn btn-primary btn-lg" :to="localePath('/richiedi-una-demo')"
              >{{ t('common.requestDemo') }} <SiteIcon name="arrow-right" class="icon-arrow"
            /></NuxtLink>
            <a class="btn btn-outline btn-lg" href="#prodotto">{{ t('home.hero.watch') }}</a>
          </div>
          <ol class="steps" :aria-label="t('home.hero.stepsLabel')">
            <li v-for="(_, i) in tm('home.hero.steps')" :key="i">
              <span class="num">{{ i + 1 }}</span>
              <div>
                <strong>{{ t(`home.hero.steps.${i}.title`) }}</strong>
                <p>{{ t(`home.hero.steps.${i}.text`) }}</p>
              </div>
            </li>
          </ol>
        </div>
        <div class="stage" aria-hidden="true">
          <canvas ref="canvas" />
          <noscript>
            <img class="stage-fallback" src="/shots/oggi.webp" alt="" width="2000" height="1250" />
          </noscript>
          <img
            v-if="noWebgl"
            class="stage-fallback"
            src="/shots/oggi.webp"
            alt=""
            width="2000"
            height="1250"
          />
        </div>
      </div>
    </section>

    <section class="section problem" aria-labelledby="problem-title">
      <div class="wrap problem-grid">
        <div class="problem-copy">
          <h2 id="problem-title">{{ t('home.problem.title') }}</h2>
          <p class="lead">{{ t('home.problem.lead') }}</p>
        </div>
        <div class="converge" aria-hidden="true">
          <span v-for="[key, icon, pos] in TOOLS" :key="key" class="tool" :style="pos"
            ><SiteIcon :name="icon" />{{ t(`home.problem.tools.${key}`) }}</span
          >
          <div class="hub">
            <BrandLogo />
            <ul>
              <li v-for="(_, i) in tm('home.problem.hub')" :key="i">
                <SiteIcon name="check" />{{ t(`home.problem.hub.${i}`) }}
              </li>
            </ul>
          </div>
        </div>
      </div>
    </section>

    <section id="prodotto" class="section peach" aria-labelledby="product-title">
      <div class="wrap">
        <div class="section-head">
          <h2 id="product-title">{{ t('home.product.title') }}</h2>
          <p class="lead">{{ t('home.product.lead') }}</p>
        </div>
        <div
          class="tabs"
          role="tablist"
          :aria-label="t('home.product.tabsLabel')"
          @keydown="onTabKey"
        >
          <button
            v-for="(tab, i) in TABS"
            :id="`tab-${tab.id}`"
            :key="tab.id"
            ref="tabButtons"
            type="button"
            role="tab"
            :aria-controls="`pan-${tab.id}`"
            :aria-selected="active === i"
            :tabindex="active === i ? 0 : -1"
            @click="selectTab(i)"
          >
            {{ t(`home.product.tabs.${tab.id}.label`) }}
          </button>
        </div>
        <div
          v-for="(tab, i) in TABS"
          :id="`pan-${tab.id}`"
          :key="tab.id"
          class="tab-panel"
          role="tabpanel"
          :aria-labelledby="`tab-${tab.id}`"
          :hidden="hydrated && active !== i"
        >
          <div class="tab-copy">
            <h3>
              {{ t(`home.product.tabs.${tab.id}.title`) }}
              <SoonMark v-if="tab.feature" :feature="tab.feature" />
            </h3>
            <p>{{ t(`home.product.tabs.${tab.id}.text`) }}</p>
            <ul class="feat">
              <li v-for="(feature, j) in tab.items" :key="j">
                {{ t(`home.product.tabs.${tab.id}.items.${j}`) }}
                <SoonMark v-if="feature" :feature="feature" />
              </li>
            </ul>
          </div>
          <figure class="shot">
            <img
              :src="`/shots/${tab.shot}.webp`"
              :alt="t(`home.product.tabs.${tab.id}.alt`)"
              :loading="i === 0 ? undefined : 'lazy'"
              width="2000"
              height="1250"
            />
          </figure>
        </div>
      </div>
    </section>

    <section id="team" class="section" aria-labelledby="team-title">
      <div class="wrap">
        <div class="section-head">
          <h2 id="team-title">{{ t('home.team.title') }}</h2>
        </div>
        <dl class="roles">
          <div v-for="(_, i) in tm('home.team.roles')" :key="i">
            <dt>{{ t(`home.team.roles.${i}.role`) }}</dt>
            <dd>{{ t(`home.team.roles.${i}.question`) }}</dd>
            <dd class="where">{{ t(`home.team.roles.${i}.where`) }}</dd>
          </div>
        </dl>
      </div>
    </section>

    <section id="cliente" class="section client" aria-labelledby="client-title">
      <div class="wrap client-grid">
        <div class="section-head">
          <h2 id="client-title">{{ t('home.client.title') }}</h2>
          <p class="lead">{{ t('home.client.lead') }}</p>
          <ul class="checks">
            <li v-for="([icon, feature], i) in CLIENT_CHECKS" :key="icon">
              <SiteIcon :name="icon" />{{ t(`home.client.checks.${i}`) }}
              <SoonMark :feature="feature" />
            </li>
          </ul>
        </div>
        <div class="phone-stage">
          <div class="phone">
            <img
              src="/shots/tel-condiviso.webp"
              :alt="t('home.client.phoneAlt')"
              loading="lazy"
              width="780"
              height="1688"
            />
          </div>
        </div>
      </div>
    </section>

    <section id="chat" class="section chats" aria-labelledby="chat-title">
      <div class="wrap numbers-grid">
        <div class="section-head">
          <h2 id="chat-title">{{ t('home.chats.title') }}</h2>
          <p class="lead">{{ t('home.chats.lead') }}</p>
          <ul class="checks">
            <li v-for="(icon, i) in CHAT_CHECKS" :key="icon">
              <SiteIcon :name="icon" />{{ t(`home.chats.checks.${i}`) }}
            </li>
          </ul>
          <p class="chats-note">{{ t('home.chats.note') }}</p>
        </div>
        <figure class="numbers-shot">
          <div class="window">
            <img
              src="/shots/chat.webp"
              :alt="t('home.chats.alt')"
              loading="lazy"
              width="1520"
              height="1820"
            />
          </div>
        </figure>
      </div>
    </section>

    <section id="pubblicazione" class="section carbon" aria-labelledby="publish-title">
      <div class="wrap publish">
        <div class="section-head">
          <h2 id="publish-title">{{ t('home.publish.title') }}</h2>
          <p class="lead">{{ t('home.publish.lead') }}</p>
          <p class="platforms">
            <span><SiteIcon name="instagram" />Instagram</span>
            <span><SiteIcon name="facebook" />Facebook</span>
            <span class="later">TikTok <SoonMark feature="tiktok" /></span>
            <span class="later">LinkedIn <SoonMark feature="linkedin" /></span>
          </p>
        </div>
        <ol class="timeline" :aria-label="t('home.publish.timelineLabel')">
          <li v-for="(time, i) in TIMELINE" :key="i" :class="{ done: i === TIMELINE.length - 1 }">
            <span class="t num">{{ time }}</span>
            <div>
              <strong
                ><SiteIcon v-if="i === TIMELINE.length - 1" name="circle-check" />{{
                  t(`home.publish.timeline.${i}.title`)
                }}</strong
              >
              <p>{{ t(`home.publish.timeline.${i}.text`) }}</p>
            </div>
          </li>
        </ol>
      </div>
      <div class="wrap outcomes">
        <article v-for="(tone, i) in OUTCOMES" :key="tone" class="outcome">
          <header>
            <strong>{{ t(`home.publish.outcomes.${i}.title`) }}</strong><span
              class="pill"
              :class="tone"
              >{{ t(`home.publish.outcomes.${i}.pill`) }}</span
            >
          </header>
          <ul>
            <li v-for="[icon, name] in CONFIRMED" :key="icon + name" data-status="confirmed">
              <SiteIcon :name="icon" />{{ name
              }}<span class="st ok"
                ><SiteIcon name="circle-check" />{{ t('home.publish.confirmed') }}</span
              >
            </li>
            <li :class="`row-${tone}`" :data-status="tone === 'bad' ? 'failed' : 'unknown'">
              <SiteIcon name="instagram" />Forno Luce Lab<span class="st" :class="tone"
                ><SiteIcon :name="tone === 'bad' ? 'circle-alert' : 'clock'" />{{
                  t(`home.publish.outcomes.${i}.last`)
                }}</span
              >
            </li>
          </ul>
          <p>{{ t(`home.publish.outcomes.${i}.note`) }}</p>
        </article>
      </div>
    </section>

    <section id="numeri" class="section numbers" aria-labelledby="numbers-title">
      <div class="wrap numbers-grid">
        <div class="section-head">
          <h2 id="numbers-title">{{ t('home.numbers.title') }} <SoonMark feature="costs" /></h2>
          <p class="lead">{{ t('home.numbers.lead') }}</p>
        </div>
        <figure class="numbers-shot">
          <div class="window">
            <img
              src="/shots/statistiche.webp"
              :alt="t('home.numbers.alt')"
              loading="lazy"
              width="2000"
              height="1250"
            />
          </div>
        </figure>
      </div>
    </section>

    <section class="section sunken" aria-labelledby="start-title">
      <div class="wrap">
        <div class="section-head">
          <h2 id="start-title">{{ t('home.start.title') }}</h2>
        </div>
        <ol class="start-steps">
          <li v-for="(_, i) in tm('home.start.steps')" :key="i">
            <span class="num">{{ i + 1 }}</span>
            <h3>{{ t(`home.start.steps.${i}.title`) }}</h3>
            <p>{{ t(`home.start.steps.${i}.text`) }}</p>
          </li>
        </ol>
      </div>
    </section>

    <section class="section" aria-labelledby="trust-title">
      <div class="wrap split">
        <h2 id="trust-title">{{ t('home.trust.title') }}</h2>
        <ul class="trust">
          <li v-for="(icon, i) in TRUST" :key="icon">
            <SiteIcon :name="icon" />{{ t(`home.trust.items.${i}`) }}
          </li>
        </ul>
      </div>
    </section>

    <section id="domande" class="section sunken faq" aria-labelledby="faq-title">
      <div class="wrap split">
        <h2 id="faq-title">{{ t('home.faq.title') }}</h2>
        <div>
          <details v-for="(_, i) in tm('home.faq.items')" :key="i" :open="i === 0">
            <summary>{{ t(`home.faq.items.${i}.q`) }} <SiteIcon name="chevron-down" /></summary>
            <p>{{ t(`home.faq.items.${i}.a`) }}</p>
          </details>
        </div>
      </div>
    </section>

    <section class="closing-orange" aria-labelledby="closing-title">
      <div class="wrap closing-grid">
        <div>
          <h2 id="closing-title">{{ t('home.closing.title') }}</h2>
          <p class="lead">{{ t('home.closing.lead') }}</p>
        </div>
        <NuxtLink class="btn btn-ink btn-lg" :to="localePath('/richiedi-una-demo')"
          >{{ t('common.requestDemo') }} <SiteIcon name="arrow-right" class="icon-arrow"
        /></NuxtLink>
      </div>
    </section>
  </main>
</template>
