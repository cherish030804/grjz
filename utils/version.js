// 版本号唯一来源。
// 页面一律通过 data.versionText 绑定展示，禁止在 WXML 里再写死 v1.x：
// 1.2.0 曾出现 about 页写 v1.2.0、「我的 → 关于简易分厘记账」写 v1.0 的不一致。
// 打 Git 标签、上传界面填写的版本号、README 版本台账都必须与这里一致。
const VERSION = '1.3.1';

module.exports = {
  VERSION: VERSION,
  TEXT: 'v' + VERSION,
};
