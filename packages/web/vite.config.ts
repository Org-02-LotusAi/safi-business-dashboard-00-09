// Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const root = resolve(import.meta.dirname, '..', '..');

// Only the Supabase address and the public (anon) key reach the browser, taken from the root .env by name.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, '');
  const supabaseUrl = env.VITE_SUPABASE_URL || env.SUPABASE_URL || '';
  const supabaseAnonKey = env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY || '';
  return {
    plugins: [react()],
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(supabaseUrl),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(supabaseAnonKey),
    },
    server: {
      port: 5173,
      proxy: {
        '/v1': 'http://127.0.0.1:8180',
        '/pages': 'http://127.0.0.1:8180',
      },
    },
    build: { outDir: 'dist', emptyOutDir: true },
  };
});
