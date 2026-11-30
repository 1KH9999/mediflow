import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 개발 서버를 localhost 외에 127.0.0.1 로도 열 수 있게 허용 (개발 전용, 운영에는 영향 없음)
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
