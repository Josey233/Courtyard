import React, { useState, useMemo } from "react"
import Markdown from "react-markdown"
import {
  Code2,
  Copy,
  ExternalLink,
  Globe,
  Maximize2,
  Eye,
  Waypoints,
  PenTool,
  Braces,
  Check,
} from "lucide-react"
import { Charm } from "./portraits"
import type { SearchInfo } from "../types"
import { call, Modal } from "./kit"
import { searchURL } from "../search"

// Keep Google's own suggestion styling isolated. Rebuild only inert text,
// shapes and chips. No remote assets, navigation or page HTML are trusted.
function Suggestions({ info, id }: { info: SearchInfo; id: string }) {
  const host = React.useRef<HTMLDivElement>(null)
  const [fallback, setFallback] = useState(false)
  React.useLayoutEffect(() => {
    const box = host.current!
    const shadow = box.shadowRoot || box.attachShadow({ mode: "open" })
    shadow.replaceChildren()
    const template = document.createElement("template")
    template.innerHTML = info.suggestions || ""
    const content = template.content
    let links = 0
    for (const el of content.querySelectorAll("*")) {
      if (
        !/^(style|a|div|span|svg|path|circle|g|rect|title|defs|clipPath|linearGradient|stop|br|strong|b)$/i.test(
          el.localName,
        )
      ) {
        el.remove()
        continue
      }
      if (el.localName === "style" && /@import|url\s*\(|:host|@font-face/i.test(el.textContent || "")) {
        el.remove()
        continue
      }
      const target = el.getAttribute("href")
      for (const attr of [...el.attributes]) {
        if (
          !/^(class|xmlns|viewBox|width|height|x|y|cx|cy|r|d|fill|fill-rule|clip-rule|role|aria-label|aria-hidden|transform|stroke|stroke-width|id|style|rx|ry|offset|stop-color)$/i.test(
            attr.name,
          ) ||
          /url\s*\(/i.test(attr.value)
        )
          el.removeAttributeNode(attr)
      }
      const url = searchURL(target)
      if (
        el.localName === "a" &&
        url &&
        ["www.google.com", "vertexaisearch.cloud.google.com"].includes(new URL(url).hostname)
      ) {
        links++
        el.setAttribute("role", "link")
        el.setAttribute("tabindex", "0")
        const follow = () => call("openSource", { id, suggestion: target })
        el.addEventListener("click", follow)
        el.addEventListener("keydown", (e) => {
          if ((e as KeyboardEvent).key === "Enter") follow()
        })
      }
    }
    if (links) shadow.append(content)
    setFallback(!links)
  }, [id, info.suggestions])
  return (
    <>
      <div ref={host} style={{ contain: "content", overflow: "auto" }} />
      {fallback && info.queries?.length ? (
        <div className="webRefs">
          <strong>Google 搜索建议</strong>
          {info.queries.map((q, google) => (
            <button key={google} onClick={() => call("openSource", { id, google })}>
              {q}
            </button>
          ))}
        </div>
      ) : null}
    </>
  )
}

export function sourceLink(id: string, info?: SearchInfo) {
  return ({ href, children }: React.ComponentProps<"a">) => {
    const url = searchURL(href)
    const index = info?.links.findIndex((x) => x.url === url) ?? -1
    return index < 0 ? (
      <span title={href}>{children}</span>
    ) : (
      <button className="ref" title={href} onClick={() => call("openSource", { id, index })}>
        {children} ↗
      </button>
    )
  }
}

export function Evidence({ id, info }: { id: string; info: SearchInfo }) {
  const open = (index: number) => call("openSource", { id, index })
  if (info.error)
    return (
      <details className="webNote webFail">
        <summary>本次没查到可靠资料</summary>
        {info.model} · {info.error}
      </details>
    )
  return (
    <section className="webNote">
      <details>
        <summary className="webTop">
          <Globe size={15} />
          {info.partial ? "部分资料 · " : ""}
          {info.links.length ? info.links.length + " 条来源" : "已调用搜索 · 未返回来源链接"}{info.query && " · " + info.model}
        </summary>
        {info.query}
        <Markdown
          skipHtml
          components={{
            img: () => null,
            a: sourceLink(id, info),
          }}
        >
          {info.text}
        </Markdown>
        {info.links.length > 0 && (
          <div className="webRefs">
            {info.links.map((x, i) => (
              <button title={x.url} key={i} onClick={() => open(i)}>
                <ExternalLink size={13} />
                {i + 1} · {x.title}
              </button>
            ))}
          </div>
        )}
      </details>
      {info.suggestions || info.queries?.length ? <Suggestions info={info} id={id} /> : null}
    </section>
  )
}

// Decode as an image only. No HTML injection, scripts, remote resources or SVG event handlers.
function svgImage(value: string) {
  if (
    value.length > 160000 ||
    /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|@import|javascript:|data:|https?:\/\/(?!www\.w3\.org\/)/i.test(
      value,
    )
  )
    return
  const root = new DOMParser().parseFromString(value, "image/svg+xml").documentElement
  if (root.localName !== "svg" || root.getElementsByTagName("*").length > 1800) return
  for (const el of [root, ...root.getElementsByTagName("*")]) {
    if (
      !/^(svg|title|desc|g|defs|rect|circle|ellipse|line|polygon|polyline|path|text|tspan|clipPath|mask|marker|linearGradient|radialGradient|stop|style|pattern)$/i.test(
        el.localName,
      )
    )
      return
    for (const attr of el.attributes)
      if (/^on|href|src/i.test(attr.localName) || /url\s*\(\s*[^#\s]/i.test(attr.value)) return
  }
  if (!root.hasAttribute("xmlns")) root.setAttribute("xmlns", "http://www.w3.org/2000/svg")
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(root))
}
type Branch = { name: string; kids: Branch[] }
function mindmap(code: string) {
  const rows = code
    .replace(/\t/g, "  ")
    .split("\n")
    .filter((s) => s.trim() && !s.trim().startsWith("%%"))
  if (rows[0]?.trim() === "mindmap") rows.shift()
  if (!rows.length || rows.length > 150 || code.length > 14000) return
  const stack: { node: Branch; indent: number }[] = []
  for (const [i, row] of rows.entries()) {
    const indent = row.search(/\S/)
    const name = row
      .trim()
      .replace(/^[-*+]\s+/, "")
      .replace(/^(?:[\w-]+)?(?:\(\(|\(|\[|\{)(.+?)(?:\)\)|\)|\]|\})$/, "$1")
    const node: Branch = { name, kids: [] }
    while (stack.length && stack.at(-1)!.indent >= indent) stack.pop()
    if ((!stack.length && i > 0) || stack.length > 12) return
    stack.at(-1)?.node.kids.push(node)
    stack.push({ node, indent })
  }
  return stack[0]?.node
}
function Twig({ node, depth = 0, color = 0 }: { node: Branch; depth?: number; color?: number }) {
  const [open, set] = useState(true)
  const children = !!node.kids.length
  return (
    <div className={"twig branch" + color}>
      {children ? (
        <button
          type="button"
          className={"bud " + (depth ? "" : "seed")}
          aria-expanded={open}
          title={open ? "收起分支" : "展开分支"}
          onClick={() => set(!open)}
        >
          {!depth && <Charm kind="star" size={19} />}
          {node.name}
          {!open && <span>+{node.kids.length}</span>}
        </button>
      ) : (
        <span className="bud leaf">{node.name}</span>
      )}
      {children && open && (
        <div className="offshoots">
          {node.kids.map((child, i) => (
            <Twig key={i} node={child} depth={depth + 1} color={depth ? color : i % 4} />
          ))}
        </div>
      )}
    </div>
  )
}
function Tree({ node }: { node: Branch }) {
  const ref = React.useRef<HTMLDivElement>(null)
  const [edges, draw] = useState<{ d: string; color: string }[]>([])
  React.useLayoutEffect(() => {
    const tree = ref.current!
    function paint() {
      const origin = tree.getBoundingClientRect()
      const edges = Array.from(tree.querySelectorAll<HTMLElement>(".offshoots > .twig")).map((child) => {
        const parent = child.parentElement!.previousElementSibling!.getBoundingClientRect()
        const tip = child.firstElementChild!.getBoundingClientRect()
        const x = parent.right - origin.left - 1,
          y = parent.top + parent.height / 2 - origin.top
        const u = tip.left - origin.left + 1,
          v = tip.top + tip.height / 2 - origin.top
        const mid = (x + u) * 0.5
        return {
          d: "M" + x + " " + y + " C" + mid + " " + y + " " + mid + " " + v + " " + u + " " + v,
          color: child.classList[1],
        }
      })
      draw(edges)
    }
    const resize = new ResizeObserver(paint)
    resize.observe(tree)
    const changes = new MutationObserver((records) => {
      if (records.some((x) => !(x.target instanceof SVGElement))) paint()
    })
    changes.observe(tree, { subtree: true, childList: true })
    paint()
    return () => {
      resize.disconnect()
      changes.disconnect()
    }
  }, [node])
  return (
    <div className="tree" ref={ref}>
      <svg className="limbs" aria-hidden="true">
        {edges.map(({ d, color }, i) => (
          <path d={d} key={i} className={color} />
        ))}
      </svg>
      <Twig node={node} />
    </div>
  )
}
function highlight(code: string) {
  if (code.length > 45000) return code
  return code
    .split(
      /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\/[^\n]*|#[^\n]*|\b(?:import|from|export|function|def|class|interface|type|async|await|try|return|throw|if|else|const|let|var|for|while|in|of|not|true|false|True|False|null|None|public|private|void|new|\d+(?:\.\d+)?)\b)/g,
    )
    .map((x, i) =>
      i % 2 ? (
        <span
          key={i}
          className={
            /^['"]/.test(x) ? "literal" : /^(\/\/|#)/.test(x) ? "remark" : /^\d/.test(x) ? "number" : "word"
          }
        >
          {x}
        </span>
      ) : (
        x
      ),
    )
}
function CopyCode({ code }: { code: string }) {
  const [status, setStatus] = useState("")
  React.useEffect(() => {
    if (!status) return
    const timer = window.setTimeout(() => setStatus(""), 1600)
    return () => window.clearTimeout(timer)
  }, [status])
  const copy = async () => {
    try {
      await call("copyText", code)
      setStatus("已复制")
    } catch {
      setStatus("复制失败")
    }
  }
  return (
    <button title="复制代码" onClick={copy} aria-live="polite">
      {status === "已复制" ? <Check /> : <Copy />}
      {status || "复制"}
    </button>
  )
}
export function RichBlock({ children, ready }: { children: React.ReactNode; ready: boolean }) {
  const first = React.Children.toArray(children)[0]
  const el = React.isValidElement<{ className?: string; children?: React.ReactNode }>(first)
    ? first
    : undefined
  const code = String(el?.props.children ?? "").replace(/\n$/, "")
  const lang = (el?.props.className?.match(/language-([^\s]+)/)?.[1] || "").toLowerCase()
  const [raw, setRaw] = useState(false),
    [large, show] = useState(false)
  const svg = useMemo(
    () => (ready && (lang === "svg" || /^<svg\b/i.test(code.trim())) ? svgImage(code) : undefined),
    [ready, lang, code],
  )
  const map = useMemo(
    () =>
      ready && (lang === "mindmap" || (lang === "mermaid" && /^\s*mindmap\b/.test(code)))
        ? mindmap(code)
        : undefined,
    [ready, lang, code],
  )
  const preview = svg ? <img alt="SVG 预览" src={svg} /> : map ? <Tree node={map} /> : null
  const label = map
    ? "思维导图"
    : svg
      ? "矢量图"
      : (
          {
            js: "JavaScript",
            ts: "TypeScript",
            py: "Python",
            python: "Python",
            html: "HTML",
            css: "CSS",
            json: "JSON",
            svg: "SVG 源码",
          } as Record<string, string>
        )[lang] ||
        lang.toUpperCase() ||
        "代码"
  const Icon = map ? Waypoints : svg ? PenTool : Braces
  const lines = code.split("\n")
  if (!el) return <pre>{children}</pre>
  return (
    <div className="richBlock">
      <div className="richTools">
        <span className="richMark">
          <Icon />
        </span>
        <b>{label}</b>
        <i />
        {preview && (
          <button onClick={() => setRaw(!raw)}>
            {raw ? <Eye /> : <Code2 />}
            {raw ? "预览" : "源码"}
          </button>
        )}
        <button title="放大查看" onClick={() => show(true)}>
          <Maximize2 />
        </button>
        <CopyCode code={code} />
      </div>
      {preview && !raw ? (
        <div className="diagram">{preview}</div>
      ) : (
        <pre className="listing" tabIndex={0}>
          <code>
            {lines.length > 1 && lines.length <= 1500 && code.length <= 45000
              ? lines.map((line, i) => (
                  <span className="codeLine" data-line={i + 1} key={i}>
                    {ready && lang ? highlight(line) : line}
                    {i < lines.length - 1 && "\n"}
                  </span>
                ))
              : ready && lang ? highlight(code) : code}
          </code>
        </pre>
      )}
      {large && (
        <Modal title={label} actions={<CopyCode code={code} />} wide close={() => show(false)}>
          {preview && !raw ? (
            <div className="diagram zoomArt">{preview}</div>
          ) : (
            <pre className="listing" tabIndex={0}>
              <code>{highlight(code)}</code>
            </pre>
          )}
        </Modal>
      )}
    </div>
  )
}
