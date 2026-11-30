<script setup lang="ts">
// Every page: lang, canonical URL and hreflang from the i18n module (spec §14.5), and the link
// preview (Open Graph) with a PNG, which Facebook and LinkedIn show and an SVG they do not.
const { t } = useI18n()
const { siteUrl } = useRuntimeConfig().public
const i18nHead = useLocaleHead()

// Cloudflare Pages serves every page as a folder (/privacy/), like the sitemap: the canonical and
// hreflang addresses end with a slash too, so they do not point to a redirect.
// The 404 has no address of its own to point to.
const withSlash = (href: string) => (href.endsWith('/') ? href : `${href}/`)
const route = useRoute()
const localePath = useLocalePath()

useHead(() => ({
  htmlAttrs: i18nHead.value.htmlAttrs,
  link:
    route.path === localePath('/404')
      ? []
      : i18nHead.value.link.map((link) =>
          typeof link.href === 'string' ? { ...link, href: withSlash(link.href) } : link,
        ),
  meta: i18nHead.value.meta,
}))

useSeoMeta({
  ogSiteName: 'Feedway',
  ogImage: `${siteUrl}/brand/og-feedway.png`,
  ogImageType: 'image/png',
  ogImageWidth: 1200,
  ogImageHeight: 630,
  ogImageAlt: () => t('home.meta.ogImageAlt'),
  twitterCard: 'summary_large_image',
})
</script>

<template>
  <a class="skip" href="#contenuto">{{ t('common.skip') }}</a>
  <SiteHeader />
  <NuxtPage />
  <SiteFooter />
</template>
