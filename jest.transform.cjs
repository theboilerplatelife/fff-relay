// Jest transform: TypeScript and ES modules to CommonJS, through esbuild, which builds the relay too.
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { transformSync, version } = require('esbuild')

const self = readFileSync(__filename)

module.exports = {
  process(source, path) {
    const { code, map } = transformSync(source, {
      loader: /\.[cm]?ts$/.test(path) ? 'ts' : 'js',
      format: 'cjs',
      target: 'node20',
      sourcemap: 'external',
      sourcefile: path,
      tsconfigRaw: '{}',
    })
    return { code, map }
  },
  getCacheKey(source, path) {
    return createHash('sha256')
      .update(self)
      .update(version)
      .update(path)
      .update(source)
      .digest('hex')
  },
}
