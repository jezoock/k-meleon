<script setup lang="ts">
import { ref, watchEffect } from 'vue';

// The state of the page: the value of the editor.
const text = ref('Hello from Vue');
const submitted = ref('');
const dark = ref(false);

// Dark mode: .km-theme-dark on an ancestor of the editor beats prefers-color-scheme.
watchEffect(() => document.documentElement.classList.toggle('km-theme-dark', dark.value));

function onSubmit(event: Event) {
  // The editor is form-associated: its form data has its value under `name`.
  submitted.value = String(new FormData(event.currentTarget as HTMLFormElement).get('message'));
}
</script>

<template>
  <h1>k-meleon in Vue 3</h1>

  <p>
    <button id="theme-toggle" type="button" :aria-pressed="dark" @click="dark = !dark">Dark mode</button>
  </p>

  <form id="form" @submit.prevent="onSubmit">
    <label for="message">Message</label>
    <km-toolbar for="message"></km-toolbar>
    <!--
      A v-model-like binding: `:value` sets the property, `@kmInput` listens to the event of that name (the case matters:
      with isCustomElement, Vue keeps it as written). `v-model` itself does not work on a custom element that has no
      `modelValue` and `update:modelValue`.
    -->
    <km-editor id="message" name="message" type="notes" required placeholder="Write here" :value="text" @kmInput="text = $event.detail.value"></km-editor>
    <div><button type="submit">Send</button></div>
  </form>

  <h2>Bound value (kmInput)</h2>
  <pre id="bound">{{ text }}</pre>

  <h2>Submitted value</h2>
  <pre id="submitted">{{ submitted }}</pre>
</template>
