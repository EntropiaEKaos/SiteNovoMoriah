/** @type {import('next').NextConfig} */
const nextConfig={
  poweredByHeader:false,
  async headers(){
    return [{
      source:"/rooms/20261230/:path*",
      headers:[{key:"Cache-Control",value:"public, max-age=31536000, immutable"}]
    },{
      source:"/:path*",
      headers:[
        {key:"X-Content-Type-Options",value:"nosniff"},
        {key:"X-Frame-Options",value:"SAMEORIGIN"},
        {key:"Referrer-Policy",value:"strict-origin-when-cross-origin"},
        {key:"Permissions-Policy",value:"camera=(), microphone=(), geolocation=()"},
        {key:"Cross-Origin-Opener-Policy",value:"same-origin"}
      ]
    }];
  }
};

export default nextConfig;
