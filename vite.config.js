import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
const project = fileURLToPath(new URL('.', import.meta.url));
export default defineConfig({root:project+'prototype',envDir:project,build:{outDir:project+'dist',emptyOutDir:true},server:{host:'127.0.0.1',port:5173}});
