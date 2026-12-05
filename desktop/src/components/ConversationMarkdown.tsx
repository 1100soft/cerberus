import { createContext, memo, useContext, useState } from 'react';
import type { Root, RootContent } from 'hast';
import Markdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import { api } from '../lib/api';

const markdownCache = new Map<string, React.ReactElement>();
const RepositoryContext = createContext('');
const markdownSchema = {
  ...defaultSchema,
  protocols: { ...defaultSchema.protocols, href: [...(defaultSchema.protocols?.href ?? []), 'file'] },
};

function isFileLink(href: string) {
  return /^file:\/\//i.test(href) ||
    (!/^(?:#|\?|\/\/|\\|[a-z][a-z\d+.-]*:)/i.test(href) && !!href);
}

// Normalize paths that a URL sanitizer would otherwise interpret as schemes.
function normalizeFileLinks() {
  return (tree: Root) => {
    const visit = (node: Root | RootContent) => {
      if (node.type === 'element' && node.tagName === 'a') {
        const href = node.properties.href;
        if (typeof href === 'string') {
          if (/^[a-z]:[\\/]/i.test(href)) {
            node.properties.href = `file:///${href.replaceAll('\\', '/')}`;
          } else if (/^[\w.-]+:\d+(?::\d+)?(?:#L\d+(?:-L\d+)?)?$/i.test(href)) {
            node.properties.href = `./${href}`;
          }
        }
      }
      if ('children' in node) node.children.forEach(visit);
    };
    visit(tree);
  };
}

function editorLocation(href: string) {
  const fragment = href.match(/#L(\d+)(?:-L\d+)?$/i);
  const location = href.replace(/#.*$/, '');
  const suffix = location.match(/:(\d+)(?::(\d+))?$/);
  let path = suffix ? location.slice(0, suffix.index) : location;
  if (/^file:\/\//i.test(path)) {
    const url = new URL(path);
    if (url.host || url.search) throw new Error('Only local file links can open in the editor.');
    path = url.pathname;
    if (/^\/[a-z]:\//i.test(path)) path = path.slice(1);
  }
  return {
    path: decodeURIComponent(path),
    line: Number(fragment?.[1] ?? suffix?.[1]) || undefined,
    column: fragment ? undefined : Number(suffix?.[2]) || undefined,
  };
}

function ConversationLink({ children, href }: { children?: React.ReactNode; href?: string }) {
  const repositoryId = useContext(RepositoryContext);
  const [error, setError] = useState('');
  if (!href || /^[#?\\]/.test(href)) return <span>{children}</span>;
  if (!isFileLink(href)) return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
  if (!repositoryId) return <span>{children}</span>;
  return <><button type="button" className="conversation-file-link" title="Open in editor" onClick={() => {
    setError('');
    void Promise.resolve().then(() => api.openEditor(repositoryId, editorLocation(href))).catch(reason => setError(String(reason)));
  }}>{children}</button>{error && <small role="alert" className="config-error"> {error}</small>}</>;
}

const markdownComponents = {
  a: ConversationLink,
  img: ({ alt }: { alt?: string }) => <span>{alt ? `[Image: ${alt}]` : "[Image]"}</span>,
};
function highlight(query:string) {
  return () => (tree:any) => {
    const visit=(node:any)=>{if(!node.children)return;node.children=node.children.flatMap((child:any)=>{
      if(child.type!=='text'){visit(child);return [child];}
      const text=child.value as string,lower=text.toLocaleLowerCase(),needle=query.toLocaleLowerCase();const result:any[]=[];let start=0,at=lower.indexOf(needle);
      while(at>=0){if(at>start)result.push({type:'text',value:text.slice(start,at)});result.push({type:'element',tagName:'mark',properties:{},children:[{type:'text',value:text.slice(at,at+needle.length)}]});start=at+needle.length;at=lower.indexOf(needle,start);}
      if(start<text.length)result.push({type:'text',value:text.slice(start)});return result;
    });};visit(tree);
  };
}
export const ConversationMarkdown = memo(function ConversationMarkdown({
  text, repositoryId, query = '', agent = true,
}: {text: string; repositoryId: string; query?: string; agent?: boolean}) {
  const search = query.trim();
  const key = JSON.stringify([agent, search, text]);
  let content = markdownCache.get(key);
  if (!content) {
    // Parse assistant HTML into nodes and sanitize it before adding search marks.
    const searchPlugins = search ? [highlight(search)] : [];
    content = <Markdown
      remarkPlugins={agent ? [remarkGfm] : []}
      rehypePlugins={agent ? [rehypeRaw, normalizeFileLinks, [rehypeSanitize, markdownSchema], ...searchPlugins] : [normalizeFileLinks, ...searchPlugins]}
      components={markdownComponents}
      urlTransform={(url, key) => key === 'href' && isFileLink(url) ? url : defaultUrlTransform(url)}
    >{text}</Markdown>;
    if (markdownCache.size >= 40) markdownCache.clear();
    markdownCache.set(key, content);
  }
  return <div className="conversation-markdown"><RepositoryContext.Provider value={repositoryId}>{content}</RepositoryContext.Provider></div>;
});
