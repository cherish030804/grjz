/**
 * 从微信会话中选择文件并读取
 * 文件读取统一走 storage 适配层，缺少文件系统能力时给出明确提示而不是崩溃。
 */

const adapter = require('../storage/fsAdapter')

function capabilityError() {
  if (!adapter.isRealFS) {
    return new Error('当前预览环境不支持选择本地文件，请在微信开发者工具或真机中导入')
  }
  if (typeof wx.chooseMessageFile !== 'function') {
    return new Error('当前环境不支持选择文件')
  }
  return null
}

/**
 * 选择文件并读取为文本（用于 JSON 备份）
 * @param {Array<string>} extensions 例如 ['json']
 * @param {function} cb (err, fileInfo)
 */
function chooseAndRead(extensions, cb) {
  const capErr = capabilityError()
  if (capErr) {
    cb(capErr)
    return
  }

  wx.chooseMessageFile({
    count: 1,
    type: 'file',
    extension: extensions,
    success: function (res) {
      const file = res.tempFiles && res.tempFiles[0]
      if (!file) {
        cb(new Error('未选择文件'))
        return
      }
      let text
      try {
        text = adapter.read(file.path)
      } catch (e) {
        cb(new Error('文件读取失败，请确认文件未损坏'))
        return
      }
      cb(null, {
        name: file.name || '',
        path: file.path,
        size: file.size || 0,
        text: text
      })
    },
    fail: function (err) {
      const msg = (err && err.errMsg) || ''
      if (msg.indexOf('cancel') >= 0) {
        cb(null, null)
        return
      }
      cb(new Error('选择文件失败：' + msg))
    }
  })
}

/**
 * 选择文件并读取为二进制（用于 .xlsx）
 * @param {Array<string>} extensions 例如 ['xlsx']
 * @param {function} cb (err, fileInfo)
 */
function chooseAndReadBinary(extensions, cb) {
  const capErr = capabilityError()
  if (capErr) {
    cb(capErr)
    return
  }

  wx.chooseMessageFile({
    count: 1,
    type: 'file',
    extension: extensions,
    success: function (res) {
      const file = res.tempFiles && res.tempFiles[0]
      if (!file) {
        cb(new Error('未选择文件'))
        return
      }
      const name = file.name || ''
      if (/\.xls$/i.test(name)) {
        cb(new Error('这是旧版 .xls 文件，请用 Excel 打开后「另存为」.xlsx 再导入'))
        return
      }
      let bytes
      try {
        bytes = adapter.readBinary(file.path)
      } catch (e) {
        cb(new Error('文件读取失败，请确认文件未损坏'))
        return
      }
      if (!bytes || !bytes.length) {
        cb(new Error('文件内容为空'))
        return
      }
      return cb(null, {
        name: name,
        path: file.path,
        size: file.size || bytes.length,
        bytes: bytes
      })
    },
    fail: function (err) {
      const msg = (err && err.errMsg) || ''
      if (msg.indexOf('cancel') >= 0) {
        cb(null, null)
        return
      }
      cb(new Error('选择文件失败：' + msg))
    }
  })
}

function readTextFile(path) {
  return adapter.read(path)
}

function sizeText(bytes) {
  if (!bytes || bytes <= 0) return '0 KB'
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / 1024 / 1024).toFixed(2) + ' MB'
}

module.exports = { chooseAndRead, chooseAndReadBinary, readTextFile, sizeText }
