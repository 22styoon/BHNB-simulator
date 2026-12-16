import { defineConfig } from 'vite';
import { buildLabel, classServer } from './scripts/build-label.mjs';

export default defineConfig({
  // 화면의 [사용 안내]와 관리자 페이지에 보이는 버전. 학생 노트북마다 같은 판인지 확인하는 데 쓴다
  define: { __BUILD__: JSON.stringify(buildLabel()), __CLASS_SERVER__: JSON.stringify(classServer()) },
  // GitHub Pages 등 하위 경로에서도 열리도록 상대 경로로 빌드
  base: './',
  // 3D 망원경 모형 (src/telescope3d)
  assetsInclude: ['**/*.glb'],
  server: { open: true },
  build: {
    chunkSizeWarningLimit: 1500,
    // 함께 묶이는 npm 패키지의 라이선스 원문을 모아 둠 (scripts/build-single.mjs가 화면과 파일에 넣음)
    license: { fileName: '.vite/licenses.json' },
    // 압축해도 라이선스 주석(@license, @preserve)은 남김
    rolldownOptions: { output: { comments: { legal: true } } },
  },
});
