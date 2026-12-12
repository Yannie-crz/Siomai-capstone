import { defineConfig, loadEnv } from 'vite'
import path from 'path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { visualizer } from 'rollup-plugin-visualizer'
import fs from 'fs'
import { execSync } from 'child_process'

function getGitShortSha(): string {
  const envSha =
    process.env.RENDER_GIT_COMMIT ||
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.GITHUB_SHA ||
    process.env.VITE_GIT_COMMIT
  if (envSha) return envSha.trim().slice(0, 7)
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
  } catch (_) {
    return ''
  }
}

function getBuildInfo(env: Record<string, string>) {
  let pkgVersion = '2.6.0'
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'))
    if (pkg.version) pkgVersion = pkg.version
  } catch (_) {}

  const rawVersion = env.VITE_APP_VERSION || process.env.VITE_APP_VERSION || pkgVersion
  const baseVersion = rawVersion.startsWith('v') ? rawVersion : `v${rawVersion}`
  const sha = getGitShortSha()
  const appVersion = sha ? `${baseVersion} (${sha})` : baseVersion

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
