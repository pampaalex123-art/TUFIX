/**
 * Safe Markdown rendering for terms: formatting, plain text, XSS, and link schemes.
 */
import React from 'react';
import { renderToString } from 'react-dom/server';
import TermsMarkdown from '../components/shared/TermsMarkdown';
import { isSafeTermsHref, parseTermsMarkdown } from '../utils/terms/markdown';
import { TERMS_QA_SPANISH_SAMPLE } from '../utils/terms/qaSample';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const PLAIN = `Welcome to TUFIX!

These are the default terms and services.

1. Introduction
By using our application, you agree to be bound by these Terms of Service.

2. Services
Our platform connects users seeking services with independent professional service providers.`;

function html(content: string): string {
  return renderToString(<TermsMarkdown content={content} />);
}

function main() {
  const formatted = html(TERMS_QA_SPANISH_SAMPLE);
  assert(formatted.includes('<h1'), 'Spanish sample renders a heading');
  assert(formatted.includes('<h2'), 'Spanish sample renders section headings');
  assert(formatted.includes('<ul'), 'Spanish sample renders a bullet list');
  assert(formatted.includes('<ol'), 'Spanish sample renders a numbered list');
  assert(formatted.includes('<strong>TUFIX</strong>'), 'Spanish sample renders bold');
  assert(formatted.includes('href="https://tufix.vercel.app"'), 'https links are kept');
  assert(formatted.includes('href="mailto:soporte@tufix.example"'), 'mailto links are kept');
  assert(!formatted.includes('**TUFIX**'), 'bold markers are not shown raw');

  const plain = html(PLAIN);
  assert(plain.includes('Welcome to TUFIX!'), 'plain terms keep the opening line');
  assert(plain.includes('1. Introduction'), 'plain numbered headings stay as text');
  assert(!plain.includes('<ol'), 'isolated numbered lines are not turned into a list');
  assert(plain.includes('By using our application'), 'plain body text remains');

  const xss = html('Hello <script>alert(1)</script> **world** <img src=x onerror=alert(1)>');
  assert(!xss.includes('<script>'), 'script tags are not rendered as HTML');
  assert(xss.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'script tags are escaped as text');
  assert(!xss.includes('<img'), 'raw image HTML is not rendered');
  assert(xss.includes('<strong>world</strong>'), 'markdown still works beside escaped HTML');

  assert(!isSafeTermsHref('javascript:alert(1)'), 'javascript links are rejected');
  assert(!isSafeTermsHref('data:text/html,hi'), 'data links are rejected');
  assert(!isSafeTermsHref('vbscript:msgbox(1)'), 'vbscript links are rejected');
  assert(isSafeTermsHref('https://example.com'), 'https links are allowed');
  const blocked = html('[click](javascript:alert(1)) and [ok](https://example.com)');
  assert(!blocked.includes('href="javascript:'), 'javascript href is not emitted');
  assert(blocked.includes('[click](javascript:alert(1))'), 'unsafe links stay visible as plain text');
  assert(blocked.includes('href="https://example.com"'), 'safe href is emitted');

  const blocks = parseTermsMarkdown('# Title\n\n- one\n- two');
  assert(blocks[0]?.type === 'heading', 'parser sees headings');
  assert(blocks[1]?.type === 'ul', 'parser sees lists');

  console.log('check-terms-markdown: ok');
}

main();
