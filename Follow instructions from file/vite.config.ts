import { defineConfig, loadEnv } from 'vite'
import path from 'path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { visualizer } from 'rollup-plugin-visualizer'
import fs from 'fs'
import { execSync } from 'child_process'

const BASE_COMMIT_COUNT = 499

function getDynamicPatch(fallbackPatch: number): number {
  try {
    const raw = execSync('git rev-list --count HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
    const count = parseInt(raw, 10)
    if (!isNaN(count) && count > BASE_COMMIT_COUNT) {
      return count - BASE_COMMIT_COUNT
    }
  } catch (_) {
    // Shallow clone or non-git build fallback
  }
  return fallbackPatch
}

function getBuildInfo(env: Record<string, string>) {
  let pkgVersion = '2.6.0'
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'))
    if (pkg.version) pkgVersion = pkg.version
  } catch (_) {}

  const explicit = env.VITE_APP_VERSION || process.env.VITE_APP_VERSION
  if (explicit) {
    const appVersion = explicit.startsWith('v') ? explicit : `v${explicit}`
    return { buildNumber: appVersion, appVersion }
  }

  const [major = '2', minor = '6', patch = '0'] = pkgVersion.replace(/^v/, '').split('.')
  const dynamicPatch = getDynamicPatch(parseInt(patch, 10) || 0)
  const appVersion = `v${major}.${minor}.${dynamicPatch}`

  return {
    buildNumber: appVersion,
    appVersion,
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const enableVisualizer = env.ANALYZE === 'true' || process.env.ANALYZE === 'true'
  const buildInfo = getBuildInfo(env)

  return {
    define: {
      __APP_BUILD_INFO__: JSON.stringify(buildInfo.buildNumber),
      __APP_VERSION__: JSON.stringify(buildInfo.appVersion),
    },
    plugins: [
      react(),
      tailwindcss(),
      ...(enableVisualizer ? [visualizer({ filename: 'dist/stats.html', open: false })] : []),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    assetsInclude: ['**/*.svg', '**/*.csv'],
    build: {
      // increase warning threshold so we don't get noise during analysis
      chunkSizeWarningLimit: 700,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              const nm = id.split('node_modules/')[1]
              if (!nm) return 'vendor'
              const pkg = nm.startsWith('@') ? nm.split('/').slice(0, 2).join('/') : nm.split('/')[0]

              // Popular groups
              if (/^(react|react-dom|scheduler|prop-types)$/.test(pkg)) return 'vendor-react'
              if (/(chart\.js|echarts|highcharts)/.test(pkg)) return 'vendor-charts'
              if (/^(mapbox-gl|@mapbox)/.test(pkg)) return 'vendor-maps'

              // Fallback: create a per-package vendor chunk to avoid circular vendor aggregation
              return `vendor-${pkg.replace('@', '').replace('/', '-')}`
            }
          },
        },
      },
    },
  }
})
