import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {
        viewer: 'src/viewer.ts',
        sw: 'src/sw.ts',   // for Chrome
        bg: 'src/bg.ts'    // for Firefox
      },
      output: {
        entryFileNames: '[name].js',
        assetFileNames: 'assets/[name].[ext]'
      }
    },
    emptyOutDir: true
  },
  publicDir: 'public'
});
