"use client";

import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/ui/code-block";

export function JsonViewer({
  data,
  title,
  maxHeightClass = "max-h-72",
}: {
  data: unknown;
  title?: string;
  maxHeightClass?: string;
}) {
  const formatted =
    typeof data === "string" ? data : JSON.stringify(data, null, 2) ?? "null";

  return (
    <CodeBlock size="sm">
      {title ? (
        <CodeBlockHeader>
          <CodeBlockTitle>{title}</CodeBlockTitle>
        </CodeBlockHeader>
      ) : null}
      <CodeBlockActions>
        <CodeBlockCopyButton value={formatted} />
      </CodeBlockActions>
      <CodeBlockContent className={maxHeightClass} wrap>
        {formatted}
      </CodeBlockContent>
    </CodeBlock>
  );
}
