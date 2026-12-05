import tailwindcss from "@tailwindcss/vite";
import pkg from "./package.json" with { type: "json" };

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
	compatibilityDate: "2026-03-01",
	devtools: { enabled: true },

	future: {
		compatibilityVersion: 5,
	},

	experimental: {
		// Compat 5 turns Nitro auto-imports off, but nuxt-umami 3.2.1 (latest,
		// unmaintained) imports `useRuntimeConfig` from `#imports` in its server
		// proxy. Drop this once nuxt-umami is replaced (it also imports `h3`
		// directly, so it will not survive Nuxt 5's h3 v2 either).
		nitroAutoImports: true,
	},

	modules: [
		"@pinia/nuxt",
		"@vueuse/nuxt",
		"shadcn-nuxt",
		"@nuxt/icon",
		"@vueuse/motion/nuxt",
		"@nuxt/scripts",
		"nuxt-umami",
		"@nuxtjs/seo",
	],

	css: ["~/assets/css/main.css"],

	vite: {
		// biome-ignore lint/suspicious/noExplicitAny: vite/rollup type mismatch — fixed in next Nuxt release
		plugins: [tailwindcss() as any],
	},

	runtimeConfig: {
		rybbit: {
			siteId: process.env.NUXT_RYBBIT_SITE_ID || "",
		},
		umami: {
			id: process.env.NUXT_UMAMI_SITE_ID || "",
		},
		// Public keys (exposed to client)
		public: {
			// Read from package.json so the footer cannot drift from the release,
			// and so sync-version.ts needs no extra target.
			version: pkg.version,
			siteUrl: process.env.NUXT_PUBLIC_SITE_URL || "https://conduit-admin.anorebel.net",
			adminApiUrl: process.env.NUXT_PUBLIC_ADMIN_API_URL || "/admin/v1",
			adminWsUrl: process.env.NUXT_PUBLIC_ADMIN_WS_URL || "",
		},
	},

	app: {
		head: {
			title: "Conduit Admin",
			meta: [
				{
					name: "description",
					content: "Conduit Server Administration Dashboard",
				},
			],
			script: process.env.NUXT_RYBBIT_SITE_ID
				? [
						{
							src: "https://rybbit.anorebel.net/api/script.js",
							defer: true,
							"data-site-id": process.env.NUXT_RYBBIT_SITE_ID,
						},
					]
				: [],
		},
	},

	// Site configuration for SEO
	site: {
		url: "https://conduit-admin.anorebel.net",
		name: "Conduit Admin",
		description: "Conduit Server Administration Dashboard",
		defaultLocale: "en",
	},

	// @nuxtjs/seo 6.1 serves plain XML sitemaps by default; keep the stylesheet.
	sitemap: {
		xsl: true,
	},

	// Robots configuration
	robots: {
		allow: "/",
		sitemap: ["https://conduit-admin.anorebel.net/sitemap.xml"],
	},

	umami: {
		id: process.env.NUXT_UMAMI_SITE_ID || "",
		host: "https://umami.anorebel.net",
		autoTrack: true,
		proxy: "cloak",
	},

	scripts: {
		registry: {
			// rybbitAnalytics: {
			// 	scriptInput: {
			// 		src: "https://rybbit.anorebel.net/api/script.js",
			// 	},
			// 	siteId: process.env.NUXT_RYBBIT_SITE_ID || "",
			// },
		},
	},

	shadcn: {
		prefix: "",
		componentDir: "@/components/ui",
	},
});
