<script setup lang="ts">
/**
 * A trial of the iPhone's keyboard (prova 0.21.3, C.1; docs/decisioni-aperte.md). The name
 * «search» took the home address away and gave the corrector back; over the post's text the
 * button «Inserisci info» was still there. Safari seems to show it for a whole form, and the box tried
 * then shared the page with others in no form: here each candidate stands alone. Only a real
 * iPhone can tell. Not linked from the panel; it goes once the answer is in.
 */
definePageMeta({ layout: 'auth' })

const { t } = useI18n()
useHead({ title: () => t('keyboardTrial.title') })

// the box of the editor (CaptionEditor)
const box =
  'block min-h-20 w-full resize-none rounded-control border border-(--app-field-border) bg-(--app-surface) px-3 py-2.5 text-base outline-none placeholder:text-(--app-text-muted) focus:border-(--app-focus)'
</script>

<template>
  <div class="space-y-6" data-keyboard-trial>
    <div class="space-y-2">
      <h1>{{ $t('keyboardTrial.title') }}</h1>
      <p class="text-detail text-(--app-text-muted)">{{ $t('keyboardTrial.intro') }}</p>
      <p class="text-detail text-(--app-text-muted)">{{ $t('keyboardTrial.look') }}</p>
      <ol class="list-[lower-alpha] space-y-1 ps-5 text-(--app-text-muted)">
        <li>{{ $t('keyboardTrial.lookAddress') }}</li>
        <li>{{ $t('keyboardTrial.lookCorrect') }}</li>
      </ol>
    </div>

    <section class="space-y-2">
      <h2 class="font-semibold">{{ $t('keyboardTrial.field', { n: 1 }) }}</h2>
      <p class="text-detail text-(--app-text-muted)">{{ $t('keyboardTrial.variants.caption') }}</p>
      <form novalidate @submit.prevent>
        <label for="trial-1" class="sr-only">{{ $t('posts.caption.common') }}</label>
        <textarea
          id="trial-1"
          name="search"
          autocomplete="off"
          rows="3"
          :placeholder="$t('posts.caption.placeholder')"
          :class="box"
        />
      </form>
    </section>

    <section class="space-y-2">
      <h2 class="font-semibold">{{ $t('keyboardTrial.field', { n: 2 }) }}</h2>
      <p class="text-detail text-(--app-text-muted)">
        {{ $t('keyboardTrial.variants.searchForm') }}
      </p>
      <form role="search" novalidate @submit.prevent>
        <label for="trial-2" class="sr-only">{{ $t('posts.caption.common') }}</label>
        <textarea
          id="trial-2"
          name="search"
          autocomplete="off"
          rows="3"
          :placeholder="$t('posts.caption.placeholder')"
          :class="box"
        />
      </form>
    </section>

    <section class="space-y-2">
      <h2 class="font-semibold">{{ $t('keyboardTrial.field', { n: 3 }) }}</h2>
      <p class="text-detail text-(--app-text-muted)">
        {{ $t('keyboardTrial.variants.searchId') }}
      </p>
      <form novalidate @submit.prevent>
        <label for="search" class="sr-only">{{ $t('posts.caption.common') }}</label>
        <textarea
          id="search"
          name="search"
          autocomplete="off"
          rows="3"
          :placeholder="$t('posts.caption.placeholder')"
          :class="box"
        />
      </form>
    </section>

    <section class="space-y-2">
      <h2 class="font-semibold">{{ $t('keyboardTrial.field', { n: 4 }) }}</h2>
      <p class="text-detail text-(--app-text-muted)">
        {{ $t('keyboardTrial.variants.editable') }}
      </p>
      <div
        contenteditable="plaintext-only"
        role="textbox"
        aria-multiline="true"
        :aria-label="$t('posts.caption.common')"
        :class="box"
      />
    </section>

    <p class="text-detail text-(--app-text-muted)">{{ $t('keyboardTrial.temporary') }}</p>
  </div>
</template>
