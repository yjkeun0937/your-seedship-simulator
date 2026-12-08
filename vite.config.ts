import { defineConfig } from 'vitest/config';

// 상대 경로로 빌드해 GitHub Pages의 하위 경로에서도 그대로 열리게 한다.
// 시뮬레이션 테스트는 CI(GitHub Actions)에서 느려 기본 시간 한도(5초)를 넘기기 쉽다(0.11.4 배포 실패 원인).
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 700 },
  test: { testTimeout: 60_000 },
});
