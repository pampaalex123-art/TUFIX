import React, { useMemo } from 'react';
import { parseTermsMarkdown, TermsBlock, TermsInline, TermsList, TermsListItem } from '../../utils/terms/markdown';

function renderInline(nodes: TermsInline[], keyPrefix: string): React.ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    if (node.type === 'text') return <React.Fragment key={key}>{node.value}</React.Fragment>;
    if (node.type === 'bold') {
      return <strong key={key}>{renderInline(node.children, key)}</strong>;
    }
    if (node.type === 'italic') {
      return <em key={key}>{renderInline(node.children, key)}</em>;
    }
    return (
      <a
        key={key}
        href={node.href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-purple-700 underline break-all"
      >
        {renderInline(node.children, key)}
      </a>
    );
  });
}

function renderList(list: TermsList, keyPrefix: string): React.ReactNode {
  const Tag = list.type === 'ol' ? 'ol' : 'ul';
  const className = list.type === 'ol' ? 'list-decimal pl-5 space-y-1' : 'list-disc pl-5 space-y-1';
  return (
    <Tag key={keyPrefix} className={className} start={list.type === 'ol' ? list.start : undefined}>
      {list.items.map((item, index) => renderListItem(item, `${keyPrefix}-${index}`))}
    </Tag>
  );
}

function renderListItem(item: TermsListItem, key: string): React.ReactNode {
  return (
    <li key={key}>
      {renderInline(item.children, key)}
      {item.nested ? renderList(item.nested, `${key}-nested`) : null}
    </li>
  );
}

function renderBlock(block: TermsBlock, index: number): React.ReactNode {
  if (block.type === 'heading') {
    const Tag = (`h${block.level}` as 'h1' | 'h2' | 'h3' | 'h4');
    const size = block.level === 1 ? 'text-xl' : block.level === 2 ? 'text-lg' : 'text-base';
    return (
      <Tag key={index} className={`${size} font-bold text-black`}>
        {renderInline(block.children, `h-${index}`)}
      </Tag>
    );
  }
  if (block.type === 'hr') {
    return <hr key={index} className="border-slate-300" />;
  }
  if (block.type === 'blockquote') {
    return (
      <blockquote key={index} className="border-l-4 border-purple-200 pl-3 text-slate-700 space-y-2">
        {block.blocks.map((child, childIndex) => renderBlock(child, childIndex))}
      </blockquote>
    );
  }
  if (block.type === 'ul' || block.type === 'ol') {
    return renderList(block, `list-${index}`);
  }
  if (block.type !== 'paragraph') return null;
  return (
    <p key={index} className="whitespace-pre-wrap leading-relaxed">
      {block.lines.map((line, lineIndex) => (
        <React.Fragment key={lineIndex}>
          {lineIndex > 0 ? <br /> : null}
          {renderInline(line, `p-${index}-${lineIndex}`)}
        </React.Fragment>
      ))}
    </p>
  );
}

interface TermsMarkdownProps {
  content: string;
  className?: string;
}

const TermsMarkdown: React.FC<TermsMarkdownProps> = ({ content, className }) => {
  const blocks = useMemo(() => parseTermsMarkdown(content), [content]);

  return (
    <div className={`terms-markdown text-sm text-black space-y-3 ${className ?? ''}`}>
      {blocks.map((block, index) => renderBlock(block, index))}
    </div>
  );
};

export default TermsMarkdown;
