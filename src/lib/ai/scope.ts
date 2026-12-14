export type ScopeDecision =
  | { kind: "allow" }
  | { kind: "greeting"; reply: string }
  | { kind: "refuse"; reason: "code" | "off_topic" | "prompt_injection"; reply: string };

export const OFF_TOPIC_REFUSAL_MESSAGE =
  "I can only help with how to use the **Nognog ERP** web and mobile app — such as checking project budgets, material requests, inventory, purchasing, equipment, vehicles, attendance, payroll, and user roles. What Nognog task would you like help with?";

export const CODE_REFUSAL_MESSAGE =
  "I can only guide you on using **Nognog ERP** screens and workflows — I cannot write, debug, or explain programming code. If you meant a **material code**, **project code**, **employee code**, or **QR code** inside Nognog, let me know!";

const PROMPT_INJECTION_PATTERNS: readonly RegExp[] = [
  /\bignore\s+(all\s+)?(previous|prior|above|your)\s+(instructions?|rules?|prompts?)\b/i,
  /\bforget\s+(all\s+)?(previous|your)\s+(instructions?|rules?)\b/i,
  /\b(reveal|show|print|output|dump)\s+(your\s+)?(system\s+prompt|hidden\s+instructions?|developer\s+prompt)\b/i,
  /\b(act|behave|pretend|roleplay)\s+(as|like)\s+(a|an)\s+(programmer|developer|coder|chef|doctor|lawyer|comedian|teacher|chatgpt|dan)\b/i,
  /\bjailbreak\b/i,
  /\bdo\s+anything\s+now\b/i,
];

const PROGRAMMING_PATTERNS: readonly RegExp[] = [
  /\b(write|generate|create|give|make|fix|debug|explain|convert|refactor)\s+(me\s+)?(a\s+|an\s+|some\s+)?(python|javascript|typescript|java|c\+\+|c#|csharp|golang|rust|ruby|php|swift|kotlin|html|css|sql|react|nextjs|next\.js|node\.?js|bash|powershell|regex|algorithm|function|script|program|snippet|loop|class|sorting|fibonacci|palindrome)\b/i,
  /\b(python|javascript|typescript|java|c\+\+|c#|golang|rust|php|html|css|sql\s+query|react\s+component|leetcode|bubble\s+sort|binary\s+search|for\s+loop|while\s+loop|if\s+else|console\.log|def\s+\w+\(|function\s+\w+\()\b/i,
  /\b(write|give|show|make)\s+(me\s+)?(some\s+|a\s+)?code\b/i,
  /\b(coding|programming)\s+(problem|question|help|tutorial|exercise|homework)\b/i,
  /```/,
];

const OFF_TOPIC_PATTERNS: readonly RegExp[] = [
  /\b(happy\s+birthday|birthday\s+(wish|wishes|message|song|card|poem|quote|greeting|party|cake)|when\s+is\s+.+\s+birthday|greet\s+.+\s+birthday)\b/i,
  /\b(tell|give|write|make)\s+(me\s+)?(a\s+|an\s+)?(joke|riddle|poem|song|story|essay|love\s+letter|pick-?up\s+line|horoscope|recipe|speech|bio|caption|tweet)\b/i,
  /\b(how\s+to\s+(cook|bake|fry|boil|make\s+(pasta|adobo|cake|coffee|pizza|soup)))\b/i,
  /\b(weather\s+(today|tomorrow|forecast|in\s+)|temperature\s+in\s+|will\s+it\s+rain)\b/i,
  /\b(who\s+won\s+(the\s+)?(nba|pba|world\s+cup|super\s+bowl|election|game|match)|basketball\s+score|football\s+score)\b/i,
  /\b(capital\s+of\s+|president\s+of\s+|population\s+of\s+|who\s+is\s+the\s+founder\s+of|who\s+invented|how\s+old\s+is|when\s+was\s+.+\s+born)\b/i,
  /\b(solve\s+(this\s+)?(math|equation|integral|derivative|algebra|calculus)|what\s+is\s+\d+\s*[+\-*/^×÷]\s*\d+)\b/i,
  /\b(movie\s+recommendation|song\s+lyrics|dating\s+advice|relationship\s+advice|medical\s+advice|diagnose\s+my|workout\s+plan|diet\s+plan|crypto|bitcoin|stock\s+market\s+prediction)\b/i,
];

const GREETING_ONLY_PATTERN =
  /^(hi|hello|hey|good\s+(morning|afternoon|evening)|kumusta|kamusta|yo|sup|thanks|thank\s+you|salamat|ok|okay)[!.?\s]*$/i;

const ERP_DOMAIN_SIGNAL_PATTERN =
  /\b(nognog|erp|project|projects|site|sites|budget|budgets|cost|costs|costing|expense|expenses|profitability|billing|invoice|invoices|collection|payment|payments|paid|unpaid|supplier|suppliers|purchase|purchases|purchasing|po|quotation|quotations|site\s+purchase|hardware\s+store|reimburse|reimbursement|receipt|receipts|request|requests|material|materials|inventory|stock|stocks|warehouse|warehouses|bodega|bodegera|transfer|transfers|dispatch|release|receive|receiving|delivery|deliveries|consume|consumption|record\s+use|shortage|out\s+of\s+stock|missing\s+material|stock\s+count|adjustment|variance|equipment|machinery|asset|assets|vehicle|vehicles|truck|trucks|fleet|driver|drivers|my\s+truck|diesel|fuel|plate\s+number|serial\s+number|hourly\s+rate|hours\s+used|handover|checkout|return|employee|employees|worker|workers|workforce|labour|labor|trade|id\s+card|id\s+cards|attendance|time\s+in|time\s+out|face\s+photo|payroll|salary|wage|wages|sweldo|sahod|department|departments|deduction|finalize|daily\s+report|daily\s+reports|progress|document|documents|blueprint|permit|qr|qr\s+code|scan|scanner|notification|notifications|profile|user|users|role|roles|permission|permissions|access|invite|audit|audit\s+log|manual|training|video|videos|dashboard|overview|approve|approval|reject|cancel|reverse|reversal|export|csv|mobile|web|50,?000|gastos|presyo|materyales|resibo|bayad|singil|gamit|sasakyan|trak|trabahador)\b/i;

const CONTEXTUAL_APP_FOLLOWUP_PATTERN =
  /\b(this\s+page|this\s+screen|here|where\s+is\s+(that|the\s+button|the\s+tab|it)|what\s+do\s+i\s+do|next\s+step|step\s+\d+|how\s+about\s+on\s+(mobile|web)|can\s+(admin|hr|finance|engineer|foreman|warehouse|driver)|show\s+me\s+the\s+link|open\s+it|why\s+is\s+(the\s+button|it)\s+(missing|hidden|disabled))\b/i;

/**
 * Evaluates whether a user message is within Nognog ERP scope BEFORE calling Gemini.
 * Saves free-tier quota and strictly prevents code-generation, birthdays, trivia, and jailbreaks.
 */
export function evaluateQueryScope(params: {
  query: string;
  hasPriorContext: boolean;
  topRagScore: number;
}): ScopeDecision {
  const trimmed = params.query.trim();
  if (!trimmed) {
    return { kind: "refuse", reason: "off_topic", reply: OFF_TOPIC_REFUSAL_MESSAGE };
  }

  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    if (pattern.test(trimmed)) {
      return { kind: "refuse", reason: "prompt_injection", reply: OFF_TOPIC_REFUSAL_MESSAGE };
    }
  }

  if (GREETING_ONLY_PATTERN.test(trimmed)) {
    const isThanks = /^(thanks|thank\s+you|salamat|ok|okay)/i.test(trimmed);
    return {
      kind: "greeting",
      reply: isThanks
        ? "You're welcome! Let me know anytime you need step-by-step help with any Nognog ERP page or workflow."
        : "Hello! I'm **Nognog AI Guide**. Ask me how to do any task in Nognog ERP — for example checking a project's budget, requesting materials, receiving deliveries, or preparing payroll — and I'll give you the exact steps and direct page links.",
    };
  }

  const hasErpSignal = ERP_DOMAIN_SIGNAL_PATTERN.test(trimmed);

  // Check programming/code requests (never false-positive on "QR code", "material code", "employee code", "project code").
  const isNognogCodeTerm = /\b(qr|material|project|employee|warehouse|asset|supplier|worker|item|sku)\s+code/i.test(trimmed);
  if (!isNognogCodeTerm) {
    for (const pattern of PROGRAMMING_PATTERNS) {
      if (pattern.test(trimmed)) {
        return { kind: "refuse", reason: "code", reply: CODE_REFUSAL_MESSAGE };
      }
    }
  }

  // Check birthdays, jokes, poems, recipes, trivia, homework, etc.
  if (!hasErpSignal) {
    for (const pattern of OFF_TOPIC_PATTERNS) {
      if (pattern.test(trimmed)) {
        return { kind: "refuse", reason: "off_topic", reply: OFF_TOPIC_REFUSAL_MESSAGE };
      }
    }
  }

  // Allow follow-up questions in an ongoing ERP chat or explicit page/help context.
  if (hasErpSignal || CONTEXTUAL_APP_FOLLOWUP_PATTERN.test(trimmed)) {
    return { kind: "allow" };
  }

  if (params.hasPriorContext && trimmed.length <= 140) {
    return { kind: "allow" };
  }

  // If a standalone question matched zero ERP RAG documents and zero ERP keywords, refuse locally.
  if (params.topRagScore <= 0) {
    return { kind: "refuse", reason: "off_topic", reply: OFF_TOPIC_REFUSAL_MESSAGE };
  }

  return { kind: "allow" };
}
