/** 备份断言：文件名必须是插件写出的形状，且内容非空 —— 「有文件」不等于「能回滚」。 */
const STAMPED = /-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;

/** @param {{name:string,size:number}[]} entries base 下所有以 bak 前缀开头的文件（size<0 表示读不到） */
export function classifyBackups(entries) {
  const valid = entries.filter((e) => STAMPED.test(e.name));
  const ignored = entries.length - valid.length;
  const unreadable = valid.filter((e) => e.size < 0).map((e) => e.name);
  const empty = valid.filter((e) => e.size === 0).map((e) => e.name);
  if (!valid.length) return { status: 'pend', count: 0, ignored, detail: 'count=0  (先用一次 install / rule apply，插件替换前会备份)' };
  if (unreadable.length) return { status: 'broken', count: valid.length, ignored, detail: 'count=' + valid.length + '  读不到：' + unreadable.join(',') };
  if (empty.length) return { status: 'broken', count: valid.length, ignored, detail: 'count=' + valid.length + '  0 字节：' + empty.join(',') + '  (这样的备份回滚等于写入空 patch)' };
  const min = Math.min(...valid.map((e) => e.size));
  return { status: 'ok', count: valid.length, ignored, detail: 'count=' + valid.length + '  min=' + min + 'B' + (ignored ? '  (忽略 ' + ignored + ' 个非备份命名的同前缀文件)' : '') };
}
