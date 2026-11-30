export function getGlobalThinkingPhrases(prompt: string, hasAttachment = false): readonly string[] {
  const text = prompt.trim().toLowerCase();

  if (hasAttachment) {
    return [
      "Reading your attached file…",
      "Analyzing uploaded content…",
      "Drafting response from file…",
    ];
  }

  if (/\b(chart|graph|bar chart|line chart|pie chart|donut|plot|visuali[sz]e)\b/i.test(text)) {
    return [
      "Gathering data for your chart…",
      "Building interactive visualization…",
      "Formatting chart layout…",
    ];
  }

  if (/\b(mermaid|flowchart|diagram|sequence|erd|mindmap|gantt|timeline)\b/i.test(text)) {
    return [
      "Mapping diagram structure…",
      "Generating Mermaid diagram…",
      "Checking labels and syntax…",
    ];
  }

  if (/\b(export|download|excel|xlsx|spreadsheet|pdf|word doc|docx)\b/i.test(text)) {
    return [
      "Organizing content sections…",
      "Structuring downloadable file…",
      "Preparing export output…",
    ];
  }

  if (
    /\b(ojt|report|reports|hours|week\s*\d*|holiday|break|schedule|calendar|intern|internship|template|profile|accomplish|verifier|status|progress)\b/i.test(
      text,
    )
  ) {
    return [
      "Checking your OJT workspace…",
      "Reviewing reports and logged hours…",
      "Preparing workspace summary…",
    ];
  }

  if (
    /\b(code|bug|error|fix|debug|typescript|javascript|react|next\.?js|python|sql|query|api|css|html|function|component|script|git)\b/i.test(
      text,
    )
  ) {
    return [
      "Analyzing code and context…",
      "Working through the solution…",
      "Formatting clean output…",
    ];
  }

  if (
    /\b(write|draft|email|letter|cover letter|translate|tagalog|taglish|english|summarize|summary|rewrite|proofread|essay|grammar)\b/i.test(
      text,
    )
  ) {
    return [
      "Reviewing tone and details…",
      "Drafting your text…",
      "Refining phrasing…",
    ];
  }

  if (/\b(calculate|compute|math|formula|percent|percentage|average|forecast|solve|equation)\b/i.test(text)) {
    return [
      "Checking inputs and numbers…",
      "Running calculations…",
      "Formatting result…",
    ];
  }

  return [
    "Thinking about your question…",
    "Putting together a clear reply…",
    "Finishing response…",
  ];
}

export function getReportThinkingPhrases(prompt: string): readonly string[] {
  const text = prompt.trim().toLowerCase();

  if (/\b(chart|graph|mermaid|flowchart|diagram|pdf|xlsx|excel|export)\b/i.test(text)) {
    return [
      "Reading this report's entries…",
      "Building visual summary…",
      "Formatting output…",
    ];
  }

  if (/\b(clear|remove|delete|reset|empty|erase)\b/i.test(text)) {
    return [
      "Checking current report fields…",
      "Clearing requested entries…",
      "Syncing live preview…",
    ];
  }

  if (/\b(hour|hours|time|total|week|date|dates|from|to|monday|friday|calendar|holiday|calc)\b/i.test(text)) {
    return [
      "Checking report dates and hours…",
      "Calculating weekly and total hours…",
      "Updating live preview…",
    ];
  }

  if (/\b(what|why|how|check|missing|review|status|ready|hi|hello|hey)\b/i.test(text) && !/\b(add|fill|update|translate|set|write|put)\b/i.test(text)) {
    return [
      "Reviewing your current report…",
      "Checking completed and missing fields…",
      "Drafting response…",
    ];
  }

  return [
    "Reading your notes…",
    "Formatting formal past-tense tasks…",
    "Syncing updates to live preview…",
  ];
}
