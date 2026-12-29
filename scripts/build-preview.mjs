import { build } from 'esbuild';
import { loadEnv } from 'vite';
const env = loadEnv('production', process.cwd(), 'VITE_');
await build({
  entryPoints: ['src/lib/pushPreviewWorker.ts'],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  globalName: 'VozPreview',
  target: 'es2020',
  outfile: 'public/push-preview.js',
  minify: true,
  define: {
    'import.meta.env.BASE_URL': JSON.stringify('./'),
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(env.VITE_SUPABASE_URL || ''),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(env.VITE_SUPABASE_ANON_KEY || ''),
  },
});
