<script setup lang="ts">
/**
 * A trial of the iPhone's keyboard (prova 0.21.0, C.5.1–C.5.3; docs/decisioni-aperte.md): Safari
 * proposes the home address above the keyboard in the post's text and in «Note interne», not in
 * «Collaborazione», and ignores `autocomplete="off"`. Which attribute counts can only be seen on
 * an iPhone: each box is one candidate, with the labels and hints of the real fields, so Matteo
 * tries them all in one go. Not linked from the panel; it goes once the answer is in.
 */
definePageMeta({ layout: 'auth' })

const { t } = useI18n()
useHead({ title: () => t('keyboardTrial.title') })

const texts = reactive<Record<string, string>>({})

// the boxes of the editor (CaptionEditor, LabelsAndNotes, CollaboratorsField)
const box =
  'block w-full resize-none rounded-control border border-(--app-field-border) bg-(--app-surface) px-3 py-2.5 text-base outline-none placeholder:text-(--app-text-muted) focus:border-(--app-focus)'
const row =
  'flex h-control items-center gap-1 rounded-control border border-(--app-field-border) bg-(--app-surface) ps-2.5 pe-1 focus-within:border-(--app-focus)'
const field =
  'h-full min-w-0 flex-1 bg-transparent text-base outline-none! placeholder:text-(--app-text-muted)'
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
        <li>{{ $t('keyboardTrial.lookCapital') }}</li>
      </ol>
    </div>

    <section class="space-y-2">
      <h2 class="font-semibold">{{ $t('keyboardTrial.field', { n: 1 }) }}</h2>
      <p class="text-detail text-(--app-text-muted)">
        {{ $t('keyboardTrial.variants.caption') }}
      </p>
      <label for="trial-1" class="sr-only">{{ $t('posts.caption.common') }}</label>
      <textarea
        id="trial-1"
        v-model="texts.a"
        autocomplete="off"
        rows="3"
        :placeholder="$t('posts.caption.placeholder')"
        :class="box"
      />
    </section>

    <section class="space-y-2">
      <h2 class="font-semibold">{{ $t('keyboardTrial.field', { n: 2 }) }}</h2>
      <p class="text-detail text-(--app-text-muted)">
        {{ $t('keyboardTrial.variants.captionSpellcheck') }}
      </p>
      <label for="trial-2" class="sr-only">{{ $t('posts.caption.common') }}</label>
      <textarea
        id="trial-2"
        v-model="texts.b"
        autocomplete="off"
        spellcheck="false"
        rows="3"
        :placeholder="$t('posts.caption.placeholder')"
        :class="box"
      />
    </section>

    <section class="space-y-2">
      <h2 class="font-semibold">{{ $t('keyboardTrial.field', { n: 3 }) }}</h2>
      <p class="text-detail text-(--app-text-muted)">
        {{ $t('keyboardTrial.variants.captionSearch') }}
      </p>
      <label for="trial-3" class="sr-only">{{ $t('posts.caption.common') }}</label>
      <textarea
        id="trial-3"
        v-model="texts.c"
        name="search"
        autocomplete="off"
        rows="3"
        :placeholder="$t('posts.caption.placeholder')"
        :class="box"
      />
    </section>

    <section class="space-y-2">
      <h2 class="font-semibold">{{ $t('keyboardTrial.field', { n: 4 }) }}</h2>
      <p class="text-detail text-(--app-text-muted)">
        {{ $t('keyboardTrial.variants.captionNoCapitals') }}
      </p>
      <label for="trial-4" class="sr-only">{{ $t('posts.caption.common') }}</label>
      <textarea
        id="trial-4"
        v-model="texts.d"
        autocomplete="off"
        autocapitalize="none"
        rows="3"
        :placeholder="$t('posts.caption.placeholder')"
        :class="box"
      />
    </section>

    <section class="space-y-2">
      <h2 class="font-semibold">{{ $t('keyboardTrial.field', { n: 5 }) }}</h2>
      <p class="text-detail text-(--app-text-muted)">
        {{ $t('keyboardTrial.variants.captionForm') }}
      </p>
      <form novalidate @submit.prevent>
        <label for="trial-5" class="sr-only">{{ $t('posts.caption.common') }}</label>
        <textarea
          id="trial-5"
          v-model="texts.e"
          autocomplete="off"
          rows="3"
          :placeholder="$t('posts.caption.placeholder')"
          :class="box"
        />
      </form>
    </section>

    <section class="space-y-2">
      <h2 class="font-semibold">{{ $t('keyboardTrial.field', { n: 6 }) }}</h2>
      <p class="text-detail text-(--app-text-muted)">{{ $t('keyboardTrial.variants.note') }}</p>
      <form novalidate :class="row" @submit.prevent>
        <label for="trial-6" class="sr-only">{{ $t('posts.notes.label') }}</label>
        <input
          id="trial-6"
          v-model="texts.f"
          type="text"
          maxlength="2000"
          autocomplete="off"
          enterkeyhint="send"
          :placeholder="$t('posts.notes.placeholder')"
          :class="field"
        />
      </form>
    </section>

    <section class="space-y-2">
      <h2 class="font-semibold">{{ $t('keyboardTrial.field', { n: 7 }) }}</h2>
      <p class="text-detail text-(--app-text-muted)">
        {{ $t('keyboardTrial.variants.noteSearch') }}
      </p>
      <form novalidate :class="row" @submit.prevent>
        <label for="trial-7" class="sr-only">{{ $t('posts.notes.label') }}</label>
        <input
          id="trial-7"
          v-model="texts.g"
          name="search"
          type="text"
          maxlength="2000"
          autocomplete="off"
          enterkeyhint="send"
          :placeholder="$t('posts.notes.placeholder')"
          :class="field"
        />
      </form>
    </section>

    <section class="space-y-2">
      <h2 class="font-semibold">{{ $t('keyboardTrial.field', { n: 8 }) }}</h2>
      <p class="text-detail text-(--app-text-muted)">
        {{ $t('keyboardTrial.variants.noteNoCapitals') }}
      </p>
      <form novalidate :class="row" @submit.prevent>
        <label for="trial-8" class="sr-only">{{ $t('posts.notes.label') }}</label>
        <input
          id="trial-8"
          v-model="texts.h"
          type="text"
          maxlength="2000"
          autocomplete="off"
          autocapitalize="none"
          enterkeyhint="send"
          :placeholder="$t('posts.notes.placeholder')"
          :class="field"
        />
      </form>
    </section>

    <section class="space-y-2">
      <h2 class="font-semibold">{{ $t('keyboardTrial.field', { n: 9 }) }}</h2>
      <p class="text-detail text-(--app-text-muted)">
        {{ $t('keyboardTrial.variants.collaborator') }}
      </p>
      <form novalidate :class="row" @submit.prevent>
        <label for="trial-9" class="sr-only">{{ $t('posts.collaborators.label') }}</label>
        <span class="text-(--app-text-muted)" aria-hidden="true">@</span>
        <input
          id="trial-9"
          v-model="texts.i"
          type="text"
          maxlength="64"
          autocomplete="off"
          autocapitalize="none"
          spellcheck="false"
          :placeholder="$t('posts.collaborators.placeholder')"
          :class="field"
        />
      </form>
    </section>

    <p class="text-detail text-(--app-text-muted)">{{ $t('keyboardTrial.temporary') }}</p>
  </div>
</template>
