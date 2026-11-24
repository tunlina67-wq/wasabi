import type { NextConfig } from "next";

// PROTOTYPE_MODE=1 (the demo build): schools, plans, payments and the admin extras are hidden.
// Their code and tables stay; only the pages are redirected home so they can't be reached by typing a URL.
// PROTOTYPE_MODE must be set when building (npm run build) as well as when running.
const HIDDEN = [
  '/contact',
  '/teacher/school/:path*',
  '/teacher/account',
  '/admin/organizations',
  '/admin/approvals',
];

const nextConfig: NextConfig = {
  // utils/db.ts reads the TiDB certificate from disk at run time; serverless hosts (Vercel) only ship traced files
  outputFileTracingIncludes: { '/*': ['./certs/isrgrootx1.pem'] },
  async redirects() {
    if (process.env.PROTOTYPE_MODE !== '1') return [];
    return HIDDEN.map((source) => ({ source, destination: '/', permanent: false }));
  },
};

export default nextConfig;
