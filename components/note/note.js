Component({
  options: { virtualHost: true },
  properties: {
    // 弹层标题：写清「这条说明是关于什么的」，不要只写「说明」
    title: { type: String, value: '' },
    // warn：与风险操作相关时图标转为警示色
    tone: { type: String, value: '' },
  },
  data: { show: false },
  methods: {
    open() { this.setData({ show: true }); },
    close() { this.setData({ show: false }); },
    // 吃掉遮罩与面板上的滑动 / 点击，避免穿透到下层页面
    block() {},
  },
});
