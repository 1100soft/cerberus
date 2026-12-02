import { memo } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';

const markdownCache = new Map<string, React.ReactElement>();
const markdownComponents = { a: ({ children, href }: { children?: React.ReactNode; href?: string }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>, img: ({ alt }: { alt?: string }) => <span>{alt ? `[Image: ${alt}]` : "[Image]"}</span> };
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
  text, query = '', agent = true,
}: {text: string; query?: string; agent?: boolean}) {
  const search = query.trim();
  const key = JSON.stringify([agent, search, text]);
  let content = markdownCache.get(key);
  if (!content) {
    // Parse assistant HTML into nodes and sanitize it before adding search marks.
    const searchPlugins = search ? [highlight(search)] : [];
    content = <Markdown
      remarkPlugins={agent ? [remarkGfm] : []}
      rehypePlugins={agent ? [rehypeRaw, rehypeSanitize, ...searchPlugins] : searchPlugins}
      components={markdownComponents}
    >{text}</Markdown>;
    if (markdownCache.size >= 40) markdownCache.clear();
    markdownCache.set(key, content);
  }
  return <div className="conversation-markdown">{content}</div>;
});
