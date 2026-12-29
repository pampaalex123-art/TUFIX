import React from 'react';
import { parseTermsMarkdown, TermsInline } from '../../utils/terms/markdown';

function renderInline(nodes: TermsInline[], keyPrefix: string): React.ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    if (node.type === 'text') return <React.Fragment key={key}>{node.value}</React.Fragment>;
    if (node.type === 'bold') {
      return <strong key={key}>{renderInline(node.children, key)}</strong>;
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

interface TermsMarkdownProps {
  content: string;
  className?: string;
}

const TermsMarkdown: React.FC<TermsMarkdownProps> = ({ content, className }) => {
  const blocks = parseTermsMarkdown(content);

  return (
    <div className={`terms-markdown text-sm text-black space-y-3 ${className ?? ''}`}>
      {blocks.map((block, index) => {
        if (block.type === 'heading') {
          const Tag = (`h${block.level}` as 'h1' | 'h2' | 'h3');
          const size = block.level === 1 ? 'text-xl' : block.level === 2 ? 'text-lg' : 'text-base';
          return (
            <Tag key={index} className={`${size} font-bold text-black`}>
              {renderInline(block.children, `h-${index}`)}
            </Tag>
          );
        }
        if (block.type === 'ul') {
          return (
            <ul key={index} className="list-disc pl-5 space-y-1">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{renderInline(item, `ul-${index}-${itemIndex}`)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === 'ol') {
          return (
            <ol key={index} className="list-decimal pl-5 space-y-1">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{renderInline(item, `ol-${index}-${itemIndex}`)}</li>
              ))}
            </ol>
          );
        }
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
      })}
    </div>
  );
};

export default TermsMarkdown;
