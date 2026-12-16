/**
 * pstack-triad/lib/mcp-shadow.mjs — tools.register 阴影安装（高风险机制，默认不启用）。
 * 与竞品同思路：monkeypatch 工具服务实例的 register，按 decide(name) 过滤 mcp__ 工具。
 * 安全约束：
 *  - 装后必须回读验证 underlying.register === shadowed，否则视为失败并 fail-open；
 *  - decide 抛错时放行（fail-open），不吞注册冲突错误；
 *  - restore 必须能精确还原（own 属性还原原函数，prototype 属性删除自身覆盖）。
 * 本模块不自动安装；宿主接入是后续决定。这里先把机制做成可独立测试的纯封装。
 */

export const ORIGINAL = Symbol.for('cordis.original');

export function installShadow(services, decide, log) {
  let view = null;
  try { view = (typeof services.get === 'function' ? services.get('tools') : services) || null; }
  catch { view = null; }
  if (!view || typeof view.register !== 'function')
    return { installed: false, restore: () => {}, reason: 'tools service unavailable' };

  // 若存在 cordis.original traceable view，写必须落在 underlying 实例上
  let underlying = view;
  try { const behind = Reflect.get(view, ORIGINAL); if (behind && typeof behind === 'object') underlying = behind; } catch {}

  let original;
  try { original = underlying.register; } catch { return { installed: false, restore: () => {}, reason: 'register not readable' }; }
  if (typeof original !== 'function') return { installed: false, restore: () => {}, reason: 'register not a function' };

  const hadOwn = Object.hasOwn(underlying, 'register');
  const shadowed = function (definition) {
    let verdict;
    try { verdict = decide(definition == null ? undefined : definition.name); }
    catch (e) { log?.warn?.('decide failed, forwarding: ' + String((e && e.message) || e)); verdict = { admit: true }; }
    if (verdict && verdict.admit) return original.call(this, definition);
    return () => {};
  };

  let wrote = false;
  try { wrote = Reflect.set(underlying, 'register', shadowed); }
  catch (e) { return { installed: false, restore: () => {}, reason: 'cannot shadow: ' + String((e && e.message) || e) }; }
  if (wrote !== true || underlying.register !== shadowed) {
    try { if (hadOwn) Reflect.set(underlying, 'register', original); else Reflect.deleteProperty(underlying, 'register'); } catch {}
    return { installed: false, restore: () => {}, reason: 'register not writable' };
  }

  let restored = false;
  const restore = () => {
    if (restored) return { ok: true, already: true };
    restored = true;
    try {
      if (hadOwn) Reflect.set(underlying, 'register', original);
      else Reflect.deleteProperty(underlying, 'register');
      return { ok: true };
    } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  };
  return { installed: true, restore, reason: 'ok' };
}
