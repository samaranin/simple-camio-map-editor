export default {
  testDir: './test/e2e',
  timeout: 30000,
  use: { viewport: { width: 1280, height: 800 } },
  reporter: [['list']],
};
