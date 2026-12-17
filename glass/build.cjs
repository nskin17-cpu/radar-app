// Rebuild from this directory with npm ci && node build.cjs.
// Ship the generated file so deployments need no package registry or build server.
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
process.chdir(__dirname);
const nodeModules = path.dirname(path.dirname(require.resolve('glisse/package.json')));
const credits = ['glisse','react','react-dom','scheduler','lucide-react'].map(
  name => name+'\n'+fs.readFileSync(path.join(nodeModules,name,'LICENSE'),'utf8'));
fs.writeFileSync('LICENSES.txt',credits.join('\n\n'));
esbuild.buildSync({
  absWorkingDir:__dirname, entryPoints:['ui.jsx'], nodePaths:[nodeModules], bundle:true, jsx:'automatic',
  minify:true, platform:'browser', target:'safari16', outfile:'../radar-glass.js',
  define:{'process.env.NODE_ENV':'"production"'}, legalComments:'inline',
  banner:{js:'/*! Generated from glass/ui.jsx by glass/build.cjs. See glass/LICENSES.txt */'}
});
