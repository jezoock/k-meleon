import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    vue({
      template: {
        compilerOptions: {
          // The km- tags are custom elements, not Vue components: Vue leaves them alone (no "failed to resolve component"),
          // sets `:value` as a property on them, and `@kmInput` listens to the event `kmInput`.
          isCustomElement: tag => tag.startsWith('km-'),
        },
      },
    }),
  ],
});
