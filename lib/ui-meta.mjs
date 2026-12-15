/**
 * pstack-triad/lib/ui-meta.mjs — 「技能 MCP 管理」展示元数据（不联网、纯数据）。
 * 为每个 skill / MCP 追加：origin（builtin | third-party）、icon（emoji）、category（分类）。
 * 未知名字一律走兜底，不抛错：UI 上永远有图标、有分类。
 */

const str = (v) => (typeof v === 'string' ? v : '');
const has = (v) => str(v).trim().length > 0;

export function skillOrigin(s) {
  if (!s) return 'third-party';
  const source = str(s.source);
  const owner = str(s.owner);
  if (source.startsWith('host-')) return 'builtin';
  if (owner.startsWith('@deepseek-ai/')) return 'builtin';
  return 'third-party';
}

export function mcpOrigin(m) {
  const owner = str(m && m.owner);
  if (owner.startsWith('@deepseek-ai/')) return 'builtin';
  return 'third-party';
}

const SKILL_RULES = [
  { re: /^ig5-/, icon: '🧪', category: '逆向分析' },
  { re: /^office/i, icon: '📄', category: '办公文档' },
  { re: /^modlens$/i, icon: '👁️', category: '视觉' },
  { re: /hindsight/i, icon: '🧠', category: '记忆' },
  { re: /^diagnose-/i, icon: '🩺', category: '诊断' },
  { re: /^(official-plugins|personalized-pages)$/i, icon: '✨', category: 'DSH 官方' },
  { re: /pstack-triad/i, icon: '🧰', category: '管理' },
];

const MCP_RULES = [
  { re: /windows|desktop|uia/i, icon: '🪟', category: '桌面' },
  { re: /vscode|editor/i, icon: '💻', category: '编辑器' },
  { re: /filesystem|file[-_]?system|^file$/i, icon: '📁', category: '文件' },
  { re: /github|^git$/i, icon: '🐙', category: '代码' },
  { re: /browser|playwright|puppeteer/i, icon: '🌐', category: '浏览器' },
  { re: /sqlite|postgres|mysql|database|^db$/i, icon: '🗄️', category: '数据库' },
  { re: /search|exa|tavily/i, icon: '🔎', category: '搜索' },
  { re: /memory/i, icon: '🧠', category: '记忆' },
];

function pick(rules, name) {
  const n = str(name);
  for (const r of rules) if (r.re.test(n)) return r;
  return null;
}

export function skillMeta(s) {
  const hit = pick(SKILL_RULES, s && s.name);
  return {
    origin: skillOrigin(s),
    icon: hit ? hit.icon : '🧩',
    category: hit ? hit.category : '其他技能',
  };
}


/** 宿主自带技能的展示描述：来自 DSH 内置 SKILL.md 的 frontmatter（4 个 office 子技能取简洁中文说明）。 */
export const HOST_SKILL_DESCRIPTIONS = {
  'diagnose-windows-sandbox-acl': 'Use on Windows for unexpected DSH sandbox access denials: workspace writes or listing fail, or an ordinarily readable path cannot be read. One bundled command inspects the path and every ancestor and repairs the ACL problems it proves in that same run. Expected confinement denials need no ACL repair.',
  'hindsight-coding-agent': 'How this machine\'s Hindsight coding-agent memory works — the plugin behind the 🧠 banner. Use when the user says "store/remember this in hindsight", asks what the memory/pages are, wants to configure per-repo memory (disable, rename banks, git depth), or something memory-related looks broken.',
  'office': 'Create, read, edit, and validate Word, PowerPoint, and Excel files; render Office files and PDFs; convert or recalculate. Load first to enable document_render, document_convert, document_recalculate.',
  'office-docx': '处理 Word 文档（.docx）：创建、读取、编辑与校验。',
  'office-pptx': '处理 PowerPoint 演示文稿（.pptx）：创建、读取、编辑与校验。',
  'office-xlsx': '处理 Excel 工作簿（.xlsx）：创建、读取、编辑与校验。',
};

export function hostSkillDescription(name) {
  return HOST_SKILL_DESCRIPTIONS[str(name)] || '';
}

export function mcpMeta(m) {
  const hit = pick(MCP_RULES, (m && (m.serverName || m.name || m.id)) || '');
  return {
    origin: mcpOrigin(m),
    icon: hit ? hit.icon : '🔌',
    category: hit ? hit.category : '其他 MCP',
  };
}

export const _rules = { SKILL_RULES, MCP_RULES };
