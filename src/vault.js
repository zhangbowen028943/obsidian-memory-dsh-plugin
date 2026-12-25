/**
 * Obsidian file service.
 *
 * Every filesystem operation of this plugin goes through this module, and every
 * path it produces is proven to live inside `<vaultRoot>/<storageDir>/`. The
 * containment rule is enforced twice: lexically on the resolved path, and again
 * on the real path of the deepest existing ancestor, so a symlink or junction
 * cannot escape the configured directory.
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export class VaultError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'VaultError'
    this.code = code
  }
}

/** Normalizes to forward slashes so stored paths stay stable on Windows. */
export function toPosix(value) {
  return String(value).replace(/\\/g, '/')
}

/** Rejects a storage-directory setting that could leave the vault. */
export function normalizeStorageDir(value, fallback = 'dsh-memory') {
  const raw = String(value ?? '').trim()
  const candidate = raw === '' ? fallback : raw
  const posix = toPosix(candidate).replace(/^\/+/, '').replace(/\/+$/, '')
  if (posix === '') throw new VaultError('INVALID_STORAGE_DIR', '存储目录不能为空')
  if (/^[A-Za-z]:/.test(posix)) throw new VaultError('INVALID_STORAGE_DIR', '存储目录必须是 vault 内的相对路径')
  const segments = posix.split('/')
  if (segments.some((segment) => segment === '..' || segment === '.')) {
    throw new VaultError('INVALID_STORAGE_DIR', '存储目录不能包含 . 或 ..')
  }
  return segments.join('/')
}

function isInside(parent, child) {
  const rel = path.relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

export class Vault {
  /**
   * @param {{ vaultRoot: string, storageDir?: string, onChange?: () => void }} options
   */
  constructor({ vaultRoot, storageDir, onChange }) {
    this.vaultRootInput = String(vaultRoot ?? '').trim()
    this.storageDir = normalizeStorageDir(storageDir)
    this.root = this.vaultRootInput === '' ? '' : path.resolve(this.vaultRootInput, this.storageDir)
    this.layoutReady = false
    this.onChange = typeof onChange === 'function' ? onChange : null
  }

  notifyChange() {
    if (!this.onChange) return
    try {
      this.onChange()
    } catch {
      // Change notification is advisory only.
    }
  }

  get configured() {
    return this.root !== ''
  }

  /** Absolute root of the managed area, or '' when no vault is configured. */
  get storageRoot() {
    return this.root
  }

  assertConfigured() {
    if (!this.configured) {
      throw new VaultError(
        'NOT_CONFIGURED',
        '尚未配置 Obsidian 库路径。请在“配置”页选择 vault 根目录后保存。',
      )
    }
  }

  /** Resolves a plugin-relative path and proves it stays inside the root. */
  resolveInside(relative) {
    this.assertConfigured()
    const rel = toPosix(String(relative ?? ''))
    if (rel.includes('\0')) throw new VaultError('INVALID_PATH', '路径包含非法字符')
    if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) {
      throw new VaultError('INVALID_PATH', '只允许使用库内相对路径')
    }
    const normalized = path.normalize(rel.split('/').filter(Boolean).join(path.sep))
    const absolute = path.resolve(this.root, normalized)
    if (!isInside(this.root, absolute)) {
      throw new VaultError('PATH_ESCAPE', `拒绝越界访问：${rel}`)
    }
    return absolute
  }

  /** Re-checks containment through the real path of the closest existing ancestor. */
  async assertRealInside(absolute) {
    let cursor = absolute
    for (;;) {
      try {
        const real = await fs.realpath(cursor)
        const realRoot = await this.realRoot()
        if (!isInside(realRoot, real)) throw new VaultError('PATH_ESCAPE', '目标路径的真实位置在库外，已拒绝')
        return
      } catch (error) {
        if (error instanceof VaultError) throw error
        if (error && error.code !== 'ENOENT') throw new VaultError('FS_ERROR', `路径检查失败：${error.message}`)
        const parent = path.dirname(cursor)
        if (parent === cursor) throw new VaultError('PATH_ESCAPE', '无法确定目标路径的归属')
        cursor = parent
      }
    }
  }

  async realRoot() {
    this.assertConfigured()
    try {
      return await fs.realpath(this.root)
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        throw new VaultError('NOT_INITIALIZED', '存储目录尚未创建，请先在“配置”页初始化')
      }
      throw new VaultError('FS_ERROR', `无法访问存储目录：${error.message}`)
    }
  }

  /** Fails with an actionable message when the configured vault is missing. */
  async assertVaultPresent() {
    this.assertConfigured()
    if (!path.isAbsolute(this.vaultRootInput) && !/^[A-Za-z]:[\\/]/.test(this.vaultRootInput)) {
      throw new VaultError('INVALID_VAULT', 'vault 根目录必须是绝对路径')
    }
    const stat = await fs.stat(path.resolve(this.vaultRootInput)).catch(() => undefined)
    if (!stat || !stat.isDirectory()) {
      throw new VaultError('VAULT_MISSING', `vault 根目录不存在或不是目录：${this.vaultRootInput}`)
    }
  }

  /** Creates the fixed directory structure described by the plugin contract. */
  async ensureLayout() {
    if (this.layoutReady) return
    await this.assertVaultPresent()
    const dirs = ['', 'user-profile', 'projects', 'logs']
    for (const dir of dirs) {
      const target = dir === '' ? this.root : path.join(this.root, dir)
      await fs.mkdir(target, { recursive: true })
    }
    this.layoutReady = true
  }

  async projectDir(projectId) {
    const safe = this.safeSegment(projectId, 'PROJECT_ID')
    return path.join('projects', safe)
  }

  /** Rejects a user-supplied single path segment. */
  safeSegment(value, code = 'INVALID_SEGMENT') {
    const raw = String(value ?? '').trim()
    if (raw === '' || raw === '.' || raw === '..' || /[\\/:*?"<>|\0]/.test(raw)) {
      throw new VaultError(code, `不合法的名称：${raw}`)
    }
    return raw
  }

  async readText(relative) {
    await this.ensureLayout()
    const absolute = this.resolveInside(relative)
    await this.assertRealInside(absolute)
    try {
      return await fs.readFile(absolute, 'utf8')
    } catch (error) {
      if (error && error.code === 'ENOENT') throw new VaultError('NOT_FOUND', `文件不存在：${toPosix(relative)}`)
      throw new VaultError('FS_ERROR', `读取失败：${error.message}`)
    }
  }

  async writeText(relative, content, { silent = false } = {}) {
    await this.ensureLayout()
    const absolute = this.resolveInside(relative)
    await this.assertRealInside(absolute)
    await fs.mkdir(path.dirname(absolute), { recursive: true })
    const temp = `${absolute}.tmp-${randomUUID().slice(0, 8)}`
    await fs.writeFile(temp, String(content ?? ''), 'utf8')
    await fs.rename(temp, absolute)
    if (!silent) this.notifyChange()
    return toPosix(relative)
  }

  async exists(relative) {
    await this.ensureLayout()
    const absolute = this.resolveInside(relative)
    try {
      const stat = await fs.stat(absolute)
      return stat.isFile()
    } catch {
      return false
    }
  }

  async listDir(relative) {
    await this.ensureLayout()
    const absolute = this.resolveInside(relative)
    try {
      const entries = await fs.readdir(absolute, { withFileTypes: true })
      return entries
        .map((entry) => ({
          name: entry.name,
          dir: entry.isDirectory(),
          path: toPosix(path.posix.join(toPosix(relative), entry.name)),
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
    } catch (error) {
      if (error && error.code === 'ENOENT') return []
      throw new VaultError('FS_ERROR', `列目录失败：${error.message}`)
    }
  }

  /** Recursively lists `*.md` files under a relative directory. */
  async listMarkdown(relative, limit = 2000) {
    const out = []
    const walk = async (dir) => {
      if (out.length >= limit) return
      for (const entry of await this.listDir(dir)) {
        if (entry.name.startsWith('.')) continue
        if (entry.dir) {
          await walk(entry.path)
          continue
        }
        if (!entry.name.toLowerCase().endsWith('.md')) continue
        out.push(entry.path)
        if (out.length >= limit) return
      }
    }
    await walk(relative)
    return out
  }

  async remove(relative) {
    await this.ensureLayout()
    const absolute = this.resolveInside(relative)
    await this.assertRealInside(absolute)
    await fs.rm(absolute, { recursive: true, force: true })
    this.notifyChange()
  }

  async move(fromRelative, toRelative) {
    await this.ensureLayout()
    const from = this.resolveInside(fromRelative)
    const to = this.resolveInside(toRelative)
    await this.assertRealInside(from)
    await this.assertRealInside(to)
    await fs.mkdir(path.dirname(to), { recursive: true })
    await fs.rename(from, to)
    this.notifyChange()
  }

  /** Moves a path into the managed trash folder instead of destroying it. */
  async toTrash(relative) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const name = toPosix(relative).split('/').filter(Boolean).pop() ?? 'item'
    const target = `.trash/${stamp}--${name}`
    await this.move(relative, target)
    return target
  }
}
