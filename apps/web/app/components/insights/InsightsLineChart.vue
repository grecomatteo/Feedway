<script setup lang="ts">
import { compact, full, lineModel, type Series } from '#shared/charts'

/**
 * A line chart of the statistics (plan 12b, Task S3), drawn with Vue from the geometry of the
 * shared module (the report draws the same as text). It takes the width of its box, never
 * stretched; a table of the days is there for screen readers, and the pointer shows a day.
 */
const props = defineProps<{
  title: string
  /** the days as written under the chart */
  labels: string[]
  /** the days written in full, for the table and the pointer */
  fullLabels: string[]
  series: Series[]
  fromMin?: boolean
}>()

const box = ref<HTMLElement | null>(null)
const width = ref(0)
let observer: ResizeObserver | null = null
onMounted(() => {
  if (!box.value) return
  width.value = box.value.clientWidth
  observer = new ResizeObserver(([entry]) => {
    if (entry) width.value = Math.floor(entry.contentRect.width)
  })
  observer.observe(box.value)
})
onBeforeUnmount(() => observer?.disconnect())

const phone = computed(() => width.value < 400)
const model = computed(() =>
  width.value <= 0
    ? null
    : lineModel({
        title: props.title,
        labels: props.labels,
        series: props.series,
        width: Math.max(240, width.value),
        height: phone.value ? 180 : 220,
        fromMin: props.fromMin ?? false,
        xLabels: phone.value ? 3 : 5,
      }),
)

// the day under the pointer
const at = ref<number | null>(null)
function point(event: PointerEvent) {
  const m = model.value
  const svg = event.currentTarget as SVGElement | null
  if (!m || !svg || m.xs.length === 0) return
  const rect = svg.getBoundingClientRect()
  const x = ((event.clientX - rect.left) / rect.width) * m.width
  let best = 0
  for (let i = 1; i < m.xs.length; i++)
    if (Math.abs((m.xs[i] ?? 0) - x) < Math.abs((m.xs[best] ?? 0) - x)) best = i
  at.value = best
}
const tip = computed(() => {
  const m = model.value
  if (!m || at.value === null) return null
  const i = at.value
  const x = m.xs[i] ?? 0
  return {
    x,
    left: `${(x / m.width) * 100}%`,
    flip: x > m.width * 0.6,
    day: props.fullLabels[i] ?? props.labels[i] ?? '',
    rows: props.series.map((s, k) => ({
      name: s.name,
      slot: s.slot,
      value: s.values[i] ?? null,
      y: m.ys[k]?.[i] ?? null,
    })),
  }
})
</script>

<template>
  <div ref="box" class="relative" data-insights-chart>
    <svg
      v-if="model"
      :viewBox="`0 0 ${model.width} ${model.height}`"
      :width="model.width"
      :height="model.height"
      role="img"
      :aria-label="title"
      class="fw-chart block max-w-full touch-pan-y overflow-visible"
      data-chart
      @pointermove="point"
      @pointerdown="point"
      @pointerleave="at = null"
    >
      <g v-for="g in model.grid" :key="`g${g.y}`">
        <line
          :x1="model.left"
          :x2="model.right"
          :y1="g.y"
          :y2="g.y"
          stroke="var(--chart-grid)"
          stroke-width="1"
        />
        <text :x="model.left - 8" :y="g.y + 4" text-anchor="end" class="tick">{{ g.label }}</text>
      </g>
      <text
        v-for="l in model.xLabels"
        :key="`x${l.x}`"
        :x="l.x"
        :y="model.height - 6"
        text-anchor="middle"
        class="tick"
      >
        {{ l.label }}
      </text>
      <template v-for="s in model.series" :key="s.name">
        <template v-if="s.end">
          <polygon v-if="s.area" :points="s.area" :fill="`var(--chart-${s.slot})`" opacity="0.1" />
          <polyline
            :points="s.points"
            fill="none"
            :stroke="`var(--chart-${s.slot})`"
            stroke-width="2"
            stroke-linejoin="round"
            stroke-linecap="round"
          />
          <circle
            :cx="s.end.x"
            :cy="s.end.y"
            r="4"
            :fill="`var(--chart-${s.slot})`"
            stroke="var(--chart-surface)"
            stroke-width="2"
          />
          <text :x="s.end.x + 9" :y="s.end.y + 4" class="end">{{ s.end.label }}</text>
        </template>
      </template>
      <g v-if="tip" aria-hidden="true">
        <line
          :x1="tip.x"
          :x2="tip.x"
          y1="12"
          :y2="model.height - 26"
          stroke="var(--app-text-muted)"
          stroke-width="1"
          stroke-dasharray="2 3"
        />
        <template v-for="r in tip.rows" :key="`t${r.name}`">
          <circle
            v-if="r.y !== null"
            :cx="tip.x"
            :cy="r.y"
            r="3.5"
            :fill="`var(--chart-${r.slot})`"
            stroke="var(--chart-surface)"
            stroke-width="2"
          />
        </template>
      </g>
    </svg>
    <div v-else :class="phone ? 'h-[180px]' : 'h-[220px]'" />
    <div
      v-if="tip"
      class="pointer-events-none absolute top-1 z-10 rounded-control border border-(--app-border) bg-(--app-surface) px-2.5 py-1.5 text-detail shadow-sm"
      :style="
        tip.flip
          ? { right: `calc(100% - ${tip.left} + 10px)` }
          : { left: `calc(${tip.left} + 10px)` }
      "
      aria-hidden="true"
    >
      <p class="font-medium">{{ tip.day }}</p>
      <p v-for="r in tip.rows" :key="r.name" class="flex items-center gap-1.5 tabular-nums">
        <i class="h-0.5 w-3 rounded" :class="r.slot === 1 ? 'bg-(--chart-1)' : 'bg-(--chart-2)'" />
        <span v-if="series.length > 1" class="text-(--app-text-muted)">{{ r.name }}</span>
        <b class="font-semibold">{{ r.value === null ? '—' : full(r.value) }}</b>
      </p>
    </div>
    <!-- the numbers of the chart, for screen readers: in a box of 1 px, since a table grows to its
         cells whatever its width (review of the 0.19.0, 2.3.4: 379 px on a 375 px phone) -->
    <div class="sr-only">
      <table>
        <caption>
          {{
            title
          }}
        </caption>
        <thead>
          <tr>
            <th scope="col">Giorno</th>
            <th v-for="s in series" :key="s.name" scope="col">{{ s.name }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(d, i) in fullLabels" :key="d">
            <th scope="row">{{ d }}</th>
            <td v-for="s in series" :key="s.name">
              {{
                s.values[i] === null || s.values[i] === undefined
                  ? '—'
                  : compact(s.values[i] as number)
              }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style>
/* the charts' colours (tavole S0, skill dataviz): blue and orange, checked on light and dark */
:root {
  --chart-1: #257de0;
  --chart-2: #f47230;
  --chart-grid: var(--app-border);
  --chart-surface: var(--app-surface);
}
.dark {
  --chart-1: #338ced;
  --chart-2: #e76624;
}
.fw-chart .tick {
  font-size: 11px;
  fill: var(--app-text-muted);
  font-variant-numeric: tabular-nums;
}
.fw-chart .end {
  font-size: 12px;
  font-weight: 600;
  fill: var(--app-text);
  font-variant-numeric: tabular-nums;
}
</style>
