// Trim the packaged Electron runtime for a smaller portable .exe, and stamp
// the app icon onto the inner exe (signAndEditExecutable is off, so
// electron-builder does not do it itself).
// dxcompiler/dxil are only loaded by WebGPU (Dawn on D3D12); the game renders
// with WebGL through ANGLE on D3D11, which uses d3dcompiler_47.dll instead.
const fs = require('fs')
const path = require('path')

const WEBGPU_ONLY = ['dxcompiler.dll', 'dxil.dll']

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return
  for (const file of WEBGPU_ONLY) {
    fs.rmSync(path.join(context.appOutDir, file), { force: true })
  }

  const { rcedit } = await import('rcedit')
  const exe = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`)
  await rcedit(exe, { icon: path.join(__dirname, '..', 'build', 'icon.ico') })
}
