<script setup lang="ts">
withDefaults(
  defineProps<{
    side: 'left' | 'right'
    /** When true, panel is currently open (icon shows "collapse"). */
    open?: boolean
    title?: string
  }>(),
  { open: true }
)
</script>

<template>
  <button
    type="button"
    class="panel-toggle"
    :class="[`side-${side}`, { open }]"
    :title="title || (side === 'left' ? (open ? '收起左侧栏' : '展开左侧栏') : open ? '收起右侧栏' : '展开右侧栏')"
    :aria-label="title || (side === 'left' ? (open ? '收起左侧栏' : '展开左侧栏') : open ? '收起右侧栏' : '展开右侧栏')"
    :aria-pressed="open"
  >
    <svg class="icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.25" />
      <path
        v-if="side === 'left'"
        d="M5.25 2.5v11"
        fill="none"
        stroke="currentColor"
        stroke-width="1.25"
      />
      <path
        v-else
        d="M10.75 2.5v11"
        fill="none"
        stroke="currentColor"
        stroke-width="1.25"
      />
    </svg>
  </button>
</template>

<style scoped>
.panel-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 6px;
  color: var(--text-muted);
  background: transparent;
  flex-shrink: 0;
  -webkit-app-region: no-drag;
}

.panel-toggle:hover {
  color: var(--text-strong);
  background: var(--bg-hover);
}

.panel-toggle.open {
  color: var(--text);
}

.icon {
  display: block;
}
</style>
