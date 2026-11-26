import type { NextConfig } from "next";

// Pages that no longer exist (schools, plans, enquiries) are sent home, in case someone has an old link.
const HIDDEN = [
  '/contact',
  '/teacher/school/:path*',
  '/admin/organizations',
  '/invite/:path*',
  '/invite/:path*',
];

const nextConfig: NextConfig = {
  // utils/db.ts reads the TiDB certificate from disk at run time; serverless hosts (Vercel) only ship traced files
  outputFileTracingIncludes: { '/*': ['./certs/isrgrootx1.pem'] },
  async redirects() {
    return HIDDEN.map((source) => ({ source, destination: '/', permanent: false }));
  },
};

export default nextConfig;
