import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // sst writes its state to .sst; watching it makes the dev server reload for nothing
  server: { watch: { ignored: ['**/.sst/**'] } },
});
