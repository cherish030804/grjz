Component({
  properties: { active: { type: String, value: '' } },
  data: {
    tabs: [
      { key: 'home', label: '首页', iconOn: '/packages/worklog/assets/tabbar/home-active.png', iconOff: '/packages/worklog/assets/tabbar/home.png' },
      { key: 'records', label: '记录', iconOn: '/packages/worklog/assets/tabbar/records-active.png', iconOff: '/packages/worklog/assets/tabbar/records.png' },
      { key: 'statistics', label: '统计', iconOn: '/packages/worklog/assets/tabbar/stats-active.png', iconOff: '/packages/worklog/assets/tabbar/stats.png' },
      { key: 'manage', label: '管理', iconOn: '/packages/worklog/assets/tabbar/manage-active.png', iconOff: '/packages/worklog/assets/tabbar/manage.png' },
      { key: 'back', label: '切换', iconOn: '', iconOff: '' }
    ]
  },
  methods: {
    onTap(e) {
      const key = e.currentTarget.dataset.key
      if (key === 'back') { require('../../utils/moduleNav').backToLauncher(); return }
      this.triggerEvent('select', { key: key })
    }
  }
})
