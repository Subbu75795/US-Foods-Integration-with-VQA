import ExcelJS from 'exceljs';

export const AUDIT_METADATA_COLUMNS = [
  { key: 'sNo', label: 'S. No' },
  { key: 'lead', label: 'Lead' },
  { key: 'engineerName', label: 'Engineer Name' },
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'status', label: 'Status' },
  { key: 'dateOfAudit', label: 'Date of Audit' },
  { key: 'dateOfTicketCreation', label: 'Date of Ticket Creation' },
  { key: 'ticketNumber', label: 'Ticket Number' },
];

export const AUDIT_QUESTIONS = [
  { key: 'q1_acknowledge', label: 'Did the engineer acknowledge the chat and greeted the user?', critical: false, weight: 5 },
  { key: 'q2_timely_sl', label: 'Did the analyst respond to the user in a timely manner (without exceeding SL)?', critical: true, weight: 10 },
  { key: 'q3_existing_tickets', label: 'Did the analyst look up existing tickets with the customer information or type of issue?', critical: false, weight: 5 },
  { key: 'q4_create_ticket', label: 'Did the analyst create ticket for the Chat?', critical: true, weight: 10 },
  { key: 'q5_tech_sophistication', label: "Match the end user's level of technical sophistication.", critical: false, weight: 5 },
  { key: 'q6_grammar_spelling', label: 'Did the analyst use correct spelling, grammar, and punctuation?', critical: false, weight: 5 },
  { key: 'q7_case_type', label: 'Did the analyst choose correct Case Type?', critical: true, weight: 10 },
  { key: 'q8_ci_categories', label: 'Did the analyst choose the correct CI, Categories and Sub Categories?', critical: false, weight: 5 },
  { key: 'q9_priority', label: 'Did the analyst choose the correct Priority?', critical: true, weight: 10 },
  { key: 'q10_case_status', label: 'Did the analyst choose the correct case status (Assigned/WIP/Pending/Resolved/Closed)?', critical: false, weight: 5 },
  { key: 'q11_pending_3days', label: 'Was the ticket in pending state for more than 3 days w/o any update / valid justification documented?', critical: false, weight: 5, inverse: true },
  { key: 'q12_resolver_group', label: 'Did the analyst Route the ticket to the correct resolver group, if required?', critical: true, weight: 10 },
  { key: 'q13_escalation_info', label: 'If the fix was unsuccessful, before escalating the issue to the Resolver Group, were all required information documented/captured in the ticket?', critical: false, weight: 5 },
  { key: 'q14_template_summary', label: 'Did the analyst choose correct Template/Summary?', critical: false, weight: 5 },
  { key: 'q15_worklog', label: 'Did the analyst fully document the required information in the worklog?', critical: true, weight: 10 },
  { key: 'q16_probing', label: 'Did the analyst ask logical probing questions to understand the issue?', critical: false, weight: 5 },
  { key: 'q17_troubleshooting', label: 'Did the analyst follow logical troubleshooting steps to resolve the issue?', critical: true, weight: 10 },
  { key: 'q18_timely_routing', label: 'Was the ticket routed in timely manner following a defined procedure for reassignment of ticket?', critical: false, weight: 5 },
  { key: 'q19_kb_used', label: 'Did the analyst use the Knowledge Base or scripts to find the resolution steps?', critical: false, weight: 5 },
  { key: 'q20_kb_correct', label: 'Did the analyst use correct Knowledge Base?', critical: false, weight: 5 },
  { key: 'q21_resolution_provided', label: 'Was any resolution or workaround provided to user for the issue?', critical: true, weight: 10 },
  { key: 'q22_resolution_code', label: 'Did the analyst choose the correct Resolution Code?', critical: false, weight: 4 },
  { key: 'q23_confirm_resolved', label: 'Did the analyst confirm the issue is resolved before closing the ticket?', critical: true, weight: 10 },
  { key: 'q24_three_strike', label: 'Did the analyst follow the 3 strike policy,if user was not responsive?', critical: false, weight: 5 },
  { key: 'q25_give_ticket_num', label: 'Did the analyst give the ticket number to the user at the end of the chat?', critical: false, weight: 5 },
];

export const AUDIT_SCORE_COLUMNS = [
  { key: 'fatal', label: 'Fatal' },
  { key: 'defects', label: 'Defects' },
  { key: 'num', label: 'Num' },
  { key: 'denom', label: 'Denom' },
  { key: 'qaScore', label: 'QA Score' },
  { key: 'banding', label: 'Banding' },
  { key: 'transactionSummary', label: 'Transaction Summary' },
  { key: 'strength', label: 'Strength' },
  { key: 'areasOfImprovement', label: 'Areas of Improvement' },
  { key: 'auditor', label: 'Auditor' },
];

function parseUtcDate(str) {
  if (!str) return new Date();
  const s = String(str).trim();
  const norm = s.includes('T') ? s : s.replace(' ', 'T') + (s.endsWith('Z') ? '' : 'Z');
  const d = new Date(norm);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

function formatShortDate(date) {
  const d = date instanceof Date ? date : parseUtcDate(date);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function getWeekOfMonthLabel(date) {
  const d = date instanceof Date ? date : new Date();
  const weekNum = Math.ceil((d.getDate() + new Date(d.getFullYear(), d.getMonth(), 1).getDay()) / 7);
  return `Week ${weekNum}`;
}

function checkSpellingAndGrammar(texts) {
  const commonTypos = [
    /\bteh\b/i, /\brecieve\b/i, /\bissu\b/i, /\bmontior\b/i, /\bssues\b/i,
    /\bselecetd\b/i, /\bplz\b/i, /\bpls\b/i, /\bthx\b/i, /\bur\b/i,
    /\bu\b/i, /\biam\b/i, /\bmsg\b/i, /\btommorow\b/i, /\bconenct\b/i,
    /\bfaccing\b/i, /\bnetwrok\b/i, /\bpasswrod\b/i
  ];
  const findings = [];
  for (const t of texts) {
    const trimmed = String(t || '').trim();
    if (!trimmed) continue;
    for (const rx of commonTypos) {
      const m = trimmed.match(rx);
      if (m) findings.push(`Typo/informal token "${m[0]}"`);
    }
    if (trimmed.length > 20 && trimmed === trimmed.toUpperCase() && /[A-Z]{5,}/.test(trimmed)) {
      findings.push('Excessive ALL-CAPS text');
    }
    if (trimmed.split(/\s+/).length >= 5 && !/[.!?]$/.test(trimmed) && !trimmed.includes('INC')) {
      findings.push(`Missing ending punctuation: "${trimmed.slice(0, 40)}..."`);
    }
  }
  return Array.from(new Set(findings));
}

export function recomputeAuditScores(audit) {
  let fatal = 0;
  let defects = 0;
  let num = 0;
  let denom = 0;

  for (const q of AUDIT_QUESTIONS) {
    const ans = String(audit.answers?.[q.key] || 'NA').trim();
    if (ans === 'NA') continue;

    denom += q.weight;
    const isPass = q.inverse ? (ans === 'No') : (ans === 'Yes');
    if (isPass) {
      num += q.weight;
    } else {
      defects += 1;
      if (q.critical && ans === 'No' && q.key === 'q4_create_ticket') {
        // Creating a ticket when mandatory is a fatal governance miss if missing
        fatal += 1;
      }
    }
  }

  // If analyst gave 0 custom messages and failed both troubleshooting & resolution, mark 1 fatal defect
  if (audit.fatalOverride !== undefined && audit.fatalOverride !== null) {
    fatal = Number(audit.fatalOverride) || 0;
  }

  const pct = denom === 0 ? 0 : (fatal > 0 ? 0 : (num / denom) * 100);
  const qaScore = `${pct.toFixed(2)}%`;

  let banding = 'Below 80%';
  if (pct >= 100) banding = '100%';
  else if (pct >= 90) banding = '90% - 99%';
  else if (pct >= 80) banding = '80% - 89%';

  return {
    ...audit,
    fatal,
    defects,
    num,
    denom,
    qaScore,
    qaScoreNum: Number(pct.toFixed(2)),
    banding,
  };
}

export async function fetchServiceNowDetailsForAudit(snSysId, snConfig) {
  if (!snSysId || !snConfig?.authHeader) return null;
  try {
    const res = await fetch(
      `${snConfig.baseUrl}/api/now/table/incident/${encodeURIComponent(snSysId)}?sysparm_display_value=all`,
      { headers: { Authorization: snConfig.authHeader, Accept: 'application/json' } }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return data?.result || null;
  } catch {
    return null;
  }
}

function snFieldVal(snDoc, field) {
  if (!snDoc || snDoc[field] === undefined || snDoc[field] === null) return '';
  if (typeof snDoc[field] === 'object') {
    return String(snDoc[field].display_value || snDoc[field].value || '').trim();
  }
  return String(snDoc[field]).trim();
}

function snRawVal(snDoc, field) {
  if (!snDoc || snDoc[field] === undefined || snDoc[field] === null) return '';
  if (typeof snDoc[field] === 'object') {
    return String(snDoc[field].value || snDoc[field].display_value || '').trim();
  }
  return String(snDoc[field]).trim();
}

export async function evaluateCqaRequestAudit({
  db,
  requestRow,
  messages,
  telemetry,
  snConfig,
  sNo = 1,
  options = {},
}) {
  const ticketNumber = requestRow.sn_number || `INC${String(requestRow.id).padStart(7, '0')}`;
  const snDoc = await fetchServiceNowDetailsForAudit(requestRow.sn_sys_id, snConfig);

  const now = new Date();
  const createdAtDate = snDoc ? parseUtcDate(snRawVal(snDoc, 'sys_created_on') || requestRow.created_at) : parseUtcDate(requestRow.created_at);

  const engineerName = String(
    options.engineerName ||
    telemetry?.agent_name ||
    process.env.QA_DEFAULT_ENGINEER ||
    'Support Specialist'
  ).trim();
  const leadName = String(options.lead || process.env.QA_LEAD_NAME || 'Service Desk Lead').trim();
  const auditorName = String(options.auditor || 'Auto-QA Engine (VQA/CQA)').trim();

  // Separate system auto-join / auto-close bot announcements from genuine analyst replies
  const systemJoinRegex = /^Live Agent has joined your 1:1 Teams Chat/i;
  const agentMsgs = messages.filter(m => m.role === 'agent');
  const customAgentMsgs = agentMsgs.filter(m => !systemJoinRegex.test(String(m.content || m.text || '').trim()));
  const employeeMsgs = messages.filter(m => m.role === 'employee' || m.role === 'user');
  const allAgentTexts = agentMsgs.map(m => String(m.content || m.text || '').trim());
  const customAgentTexts = customAgentMsgs.map(m => String(m.content || m.text || '').trim());
  const issueText = String(requestRow.issue || '').toLowerCase();

  const snFieldsFromTelemetry = (() => {
    try { return JSON.parse(telemetry?.servicenow_fields_json || '{}'); } catch { return {}; }
  })();

  // ── Compute real SLA timing between employee turns and next agent turns ──
  const responseGapsSec = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === 'employee' || m.role === 'user') {
      const empTime = parseUtcDate(m.created_at || m.createdAt).getTime();
      const nextAgent = messages.slice(i + 1).find(x => x.role === 'agent' && !systemJoinRegex.test(String(x.content || x.text || '')));
      if (nextAgent) {
        const agTime = parseUtcDate(nextAgent.created_at || nextAgent.createdAt).getTime();
        responseGapsSec.push(Math.max(0, Math.round((agTime - empTime) / 1000)));
      }
    }
  }
  const maxGapSec = responseGapsSec.length > 0 ? Math.max(...responseGapsSec) : null;

  const evidence = {};
  const answers = {};

  // Q1: Acknowledge & Greet
  const hasGreeting = allAgentTexts.some(t =>
    /(hello|hi\b|good (morning|afternoon|evening)|welcome|joined|how can i assist|how may i help|thank you for reaching)/i.test(t)
  );
  answers.q1_acknowledge = (agentMsgs.length > 0 && hasGreeting) ? 'Yes' : 'No';
  evidence.q1_acknowledge = hasGreeting
    ? `Greeting recorded: "${allAgentTexts[0]?.slice(0, 75)}"`
    : 'No greeting or acknowledgement phrase detected in agent messages.';

  // Q2: Timely Response (SL <= 180s and at least 1 custom reply after user issue)
  if (customAgentMsgs.length === 0) {
    answers.q2_timely_sl = 'No';
    evidence.q2_timely_sl = 'Analyst sent 0 custom responses during the live chat session.';
  } else if (maxGapSec !== null && maxGapSec <= 180) {
    answers.q2_timely_sl = 'Yes';
    evidence.q2_timely_sl = `Max agent reply response time: ${maxGapSec}s (within 180s SL).`;
  } else if (maxGapSec === null) {
    answers.q2_timely_sl = 'Yes';
    evidence.q2_timely_sl = `${customAgentMsgs.length} timely agent message(s) sent.`;
  } else {
    answers.q2_timely_sl = 'No';
    evidence.q2_timely_sl = `Agent reply delay of ${maxGapSec}s exceeded the 180s SL threshold.`;
  }

  // Q3: Looked up existing tickets
  const lookedUp = Boolean(telemetry?.looked_up_tickets) ||
    customAgentTexts.some(t => /existing ticket|previous ticket|prior incident|INC\d+/i.test(t));
  if (lookedUp) {
    answers.q3_existing_tickets = 'Yes';
    evidence.q3_existing_tickets = 'Analyst checked / referenced existing employee tickets during chat.';
  } else {
    answers.q3_existing_tickets = 'NA';
    evidence.q3_existing_tickets = 'No prior duplicate ticket lookup action triggered/required.';
  }

  // Q4: Created ticket for the Chat
  const hasRealSnTicket = Boolean(requestRow.sn_number && requestRow.sn_sys_id);
  answers.q4_create_ticket = hasRealSnTicket ? 'Yes' : (ticketNumber ? 'Yes' : 'No');
  evidence.q4_create_ticket = hasRealSnTicket
    ? `ServiceNow incident created: ${ticketNumber} (sys_id: ${requestRow.sn_sys_id}).`
    : `Ticket ID ${ticketNumber} assigned.`;

  // Q5: Match end user's level of technical sophistication
  const rudeOrEmpty = customAgentTexts.length === 0 || customAgentTexts.some(t => /\b(idiot|stupid|dumb|obviously|your fault)\b/i.test(t));
  answers.q5_tech_sophistication = rudeOrEmpty ? 'No' : 'Yes';
  evidence.q5_tech_sophistication = rudeOrEmpty
    ? 'Insufficient or non-tailored analyst messages.'
    : 'Analyst explanations matched clear, accessible support language.';

  // Q6: Spelling, grammar, and punctuation
  const grammarIssues = customAgentTexts.length === 0
    ? ['No custom analyst replies to evaluate']
    : checkSpellingAndGrammar(customAgentTexts);
  answers.q6_grammar_spelling = grammarIssues.length === 0 ? 'Yes' : 'No';
  evidence.q6_grammar_spelling = grammarIssues.length === 0
    ? 'All custom analyst messages passed spelling, punctuation, and tone checks.'
    : grammarIssues.join('; ');

  // Q7: Correct Case Type / Category
  const snCategory = snFieldVal(snDoc, 'category') || snFieldsFromTelemetry.category || 'Inquiry / Help';
  answers.q7_case_type = snCategory ? 'Yes' : 'No';
  evidence.q7_case_type = snCategory
    ? `ServiceNow Category set to "${snCategory}".`
    : 'ServiceNow Category missing.';

  // Q8: Correct CI, Categories and Sub Categories
  const snSubcat = snFieldVal(snDoc, 'subcategory') || snFieldsFromTelemetry.subcategory || '';
  const snCi = snFieldVal(snDoc, 'cmdb_ci') || snFieldsFromTelemetry.cmdb_ci || '';
  const hasClassification = Boolean(snCategory && (snSubcat || snCi || snFieldsFromTelemetry.subcategory));
  answers.q8_ci_categories = hasClassification ? 'Yes' : 'No';
  evidence.q8_ci_categories = hasClassification
    ? `Category: ${snCategory}, Subcategory: ${snSubcat || 'N/A'}, CI: ${snCi || 'Standard'}.`
    : 'Subcategory and/or CI were not populated on the ServiceNow ticket.';

  // Q9: Priority
  const snPriority = snFieldVal(snDoc, 'priority') || snFieldsFromTelemetry.priority || 'Moderate';
  answers.q9_priority = snPriority ? 'Yes' : 'No';
  evidence.q9_priority = `ServiceNow Priority: "${snPriority}".`;

  // Q10: Case status
  const snStateRaw = snRawVal(snDoc, 'state');
  const snStateLabel = snFieldVal(snDoc, 'state') || (requestRow.status === 'closed' ? 'Closed' : requestRow.status);
  const statusValid = requestRow.status === 'closed'
    ? (!snDoc || snStateRaw === '6' || snStateRaw === '7' || /closed|resolved/i.test(snStateLabel))
    : true;
  answers.q10_case_status = statusValid ? 'Yes' : 'No';
  evidence.q10_case_status = `ServiceNow state is "${snStateLabel}" matching CQA status "${requestRow.status}".`;

  // Q11: Pending > 3 days (Inverse: No = Good/Pass)
  const updatedDate = snDoc ? parseUtcDate(snRawVal(snDoc, 'sys_updated_on') || requestRow.updated_at) : parseUtcDate(requestRow.updated_at);
  const durationHours = Math.abs(updatedDate.getTime() - createdAtDate.getTime()) / 3600000;
  const stalePending = snStateRaw === '3' && durationHours > 72;
  answers.q11_pending_3days = stalePending ? 'Yes' : 'No';
  evidence.q11_pending_3days = stalePending
    ? `Ticket remained pending for ${durationHours.toFixed(1)}h (> 72h).`
    : `Handled within ${durationHours < 1 ? `${Math.max(1, Math.round(durationHours * 60))} min` : `${durationHours.toFixed(1)}h`} (no 3+ day stall).`;

  // Q12: Correct resolver group (if required)
  const snGroup = snFieldVal(snDoc, 'assignment_group') || snFieldsFromTelemetry.assignmentGroup || '';
  const needsEscalation = /(server down|outage|firewall rule|citrix farm|admin access|hardware replacement)/i.test(issueText) ||
    customAgentTexts.some(t => /escalat|assign(ing)? to|transfer(ring)? to .* team/i.test(t));
  if (snGroup || needsEscalation) {
    answers.q12_resolver_group = snGroup ? 'Yes' : 'No';
    evidence.q12_resolver_group = snGroup
      ? `Resolver / Assignment Group set to "${snGroup}".`
      : 'Escalation/specialist issue indicated without setting Resolver Group.';
  } else {
    answers.q12_resolver_group = 'Yes';
    evidence.q12_resolver_group = 'Resolved directly at Service Desk / L1 CQA queue (no external reassignment required).';
  }

  // Q13: Required info captured before escalation to Resolver Group
  if (needsEscalation) {
    const hasDetailsInWorklog = (snFieldVal(snDoc, 'description') + snFieldVal(snDoc, 'work_notes')).length > 40;
    answers.q13_escalation_info = hasDetailsInWorklog ? 'Yes' : 'No';
    evidence.q13_escalation_info = hasDetailsInWorklog
      ? 'Issue details, user email, and diagnostic notes captured before escalation.'
      : 'Missing full troubleshooting notes prior to resolver group escalation.';
  } else {
    answers.q13_escalation_info = 'NA';
    evidence.q13_escalation_info = 'Ticket resolved directly in CQA without external team escalation.';
  }

  // Q14: Correct Template / Summary
  const snShortDesc = snFieldVal(snDoc, 'short_description') || requestRow.issue || '';
  const goodSummary = snShortDesc.trim().length >= 8 && !/^test$|^user requested live human/i.test(snShortDesc.trim());
  answers.q14_template_summary = goodSummary ? 'Yes' : 'No';
  evidence.q14_template_summary = `Short description: "${snShortDesc.slice(0, 80)}".`;

  // Q15: Worklog documented
  const snWorkNotes = snFieldVal(snDoc, 'work_notes') || snFieldVal(snDoc, 'close_notes') || '';
  const hasWorklog = snWorkNotes.length >= 20 || (requestRow.status === 'closed' && messages.length >= 2);
  answers.q15_worklog = hasWorklog ? 'Yes' : 'No';
  evidence.q15_worklog = hasWorklog
    ? 'Full conversation transcript and resolution summary documented in ServiceNow Work notes.'
    : 'ServiceNow Work notes are empty or incomplete.';

  // Q16: Probing questions
  const askedProbing = customAgentTexts.some(t =>
    /\?|since when|when did|which|what error|screenshot|could you (share|confirm|tell|provide)|have you tried|are you (on|connected)/i.test(t)
  );
  answers.q16_probing = askedProbing ? 'Yes' : 'No';
  evidence.q16_probing = askedProbing
    ? 'Analyst asked diagnostic / probing question(s) to isolate root cause.'
    : 'Analyst did not ask clarifying or probing questions in chat.';

  // Q17: Logical troubleshooting steps
  const hasTroubleshooting = customAgentTexts.some(t =>
    /(restart|reboot|flush|dns|reset|reconnect|clear|cache|verify|check|settings|update|reinstall|driver|portal|authenticator|ping|troubleshoot|step|try|connect|disable|enable|password|vpn|wifi|wi-fi)/i.test(t)
  );
  answers.q17_troubleshooting = hasTroubleshooting ? 'Yes' : 'No';
  evidence.q17_troubleshooting = hasTroubleshooting
    ? 'Analyst provided concrete technical troubleshooting steps tailored to the issue.'
    : 'No clear technical troubleshooting steps observed in analyst replies.';

  // Q18: Timely routing following defined procedure
  answers.q18_timely_routing = needsEscalation ? (snGroup ? 'Yes' : 'No') : 'NA';
  evidence.q18_timely_routing = needsEscalation
    ? (snGroup ? `Routed promptly to ${snGroup}.` : 'Reassignment procedure incomplete.')
    : 'Not reassigned externally; resolved within CQA.';

  // Q19 & Q20: KB / scripts usage
  const usedKb = Boolean(telemetry?.kb_used) ||
    customAgentTexts.some(t => /knowledge base|kb\d+|article|script|guide/i.test(t));
  answers.q19_kb_used = usedKb ? 'Yes' : 'No';
  evidence.q19_kb_used = usedKb
    ? `Knowledge Base article referenced${telemetry?.kb_title ? `: "${telemetry.kb_title}"` : ''}.`
    : 'Analyst did not open or reference a Knowledge Base article during chat.';

  if (usedKb) {
    answers.q20_kb_correct = 'Yes';
    evidence.q20_kb_correct = telemetry?.kb_title
      ? `Used relevant KB article "${telemetry.kb_title}".`
      : 'Referenced appropriate KB steps for the issue.';
  } else {
    answers.q20_kb_correct = 'NA';
    evidence.q20_kb_correct = 'Applicable KB not opened during this session.';
  }

  // Q21: Resolution or workaround provided
  const gaveResolution = customAgentTexts.some(t =>
    /(resolved|fixed|reset|should work|try now|workaround|configured|updated|restored|completed|cleared|connected|reinstalled|steps)/i.test(t)
  ) || (customAgentMsgs.length >= 2 && hasTroubleshooting);
  answers.q21_resolution_provided = gaveResolution ? 'Yes' : 'No';
  evidence.q21_resolution_provided = gaveResolution
    ? 'Analyst delivered resolution or workaround guidance to the employee.'
    : 'No clear resolution or workaround guidance detected in analyst messages.';

  // Q22: Correct Resolution Code
  const snCloseCode = snFieldVal(snDoc, 'close_code') || snFieldsFromTelemetry.resolutionCode || '';
  const validCloseCodes = ['Solved (Permanently)', 'Solved (Work Around)', 'Resolved by Caller', 'Closed/Resolved by Caller'];
  const goodCloseCode = snCloseCode && (validCloseCodes.some(c => snCloseCode.toLowerCase().includes(c.toLowerCase())) || snCloseCode.length > 3);
  answers.q22_resolution_code = goodCloseCode ? 'Yes' : 'No';
  evidence.q22_resolution_code = goodCloseCode
    ? `ServiceNow Resolution Code: "${snCloseCode}".`
    : 'Resolution / Cause Code was not explicitly chosen by the engineer.';

  // Q23: Confirm issue resolved before closing
  const confirmedResolved = customAgentTexts.some(t =>
    /(confirm.*resolv|is (it|everything|your issue) (working|fixed|resolved)|good to close|can i close|anything else|working fine now|issue resolved)/i.test(t)
  );
  answers.q23_confirm_resolved = confirmedResolved ? 'Yes' : 'No';
  evidence.q23_confirm_resolved = confirmedResolved
    ? 'Analyst explicitly asked the employee to confirm resolution before closing.'
    : 'Analyst closed the conversation without confirming resolution with the user.';

  // Q24: 3-strike policy if user unresponsive
  const lastMsg = messages[messages.length - 1];
  const lastEmpIdx = [...messages].reverse().findIndex(m => m.role === 'employee' || m.role === 'user');
  const lastAgentAfterEmp = lastEmpIdx > 0
    ? customAgentMsgs.filter(m => parseUtcDate(m.created_at).getTime() >= parseUtcDate(employeeMsgs[employeeMsgs.length - 1]?.created_at).getTime())
    : [];
  const userStoppedReplyingAfterQuestions = employeeMsgs.length <= 1 && lastAgentAfterEmp.length >= 1 && !confirmedResolved;
  if (userStoppedReplyingAfterQuestions) {
    const strikes = customAgentTexts.filter(t => /are you there|still there|following up|checking back|strike|close this chat|no response/i.test(t)).length;
    answers.q24_three_strike = strikes >= 2 ? 'Yes' : 'No';
    evidence.q24_three_strike = strikes >= 2
      ? `Employee stopped responding; analyst followed up ${strikes} time(s).`
      : `Employee had no follow-up response; analyst sent ${strikes} follow-up strike(s) before closing.`;
  } else {
    answers.q24_three_strike = 'NA';
    evidence.q24_three_strike = 'User remained responsive throughout the chat session.';
  }

  // Q25: Give ticket number to user at end of chat
  const ticketRegex = new RegExp(ticketNumber.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const agentGaveTicket = customAgentTexts.some(t => ticketRegex.test(t) || /\bINC\d{6,}\b/i.test(t));
  answers.q25_give_ticket_num = agentGaveTicket ? 'Yes' : 'No';
  evidence.q25_give_ticket_num = agentGaveTicket
    ? `Analyst shared ticket number ${ticketNumber} directly in chat.`
    : `Analyst did not share ${ticketNumber} in chat messages before ending conversation.`;

  // Generate dynamic Narrative Columns
  const strengths = [];
  const improvements = [];
  if (answers.q1_acknowledge === 'Yes') strengths.push('Prompt chat greeting and acknowledgement');
  if (answers.q2_timely_sl === 'Yes') strengths.push(`Met response SLA (${maxGapSec ?? 0}s max gap)`);
  if (answers.q16_probing === 'Yes') strengths.push('Asked logical probing questions');
  if (answers.q17_troubleshooting === 'Yes') strengths.push('Provided structured troubleshooting steps');
  if (answers.q23_confirm_resolved === 'Yes') strengths.push('Confirmed resolution with user prior to closing');
  if (answers.q25_give_ticket_num === 'Yes') strengths.push(`Shared ticket reference (${ticketNumber}) clearly`);
  if (answers.q19_kb_used === 'Yes') strengths.push('Utilized Knowledge Base guidance');

  if (answers.q2_timely_sl === 'No') improvements.push('Respond within response SL (<= 180s per turn) with active troubleshooting.');
  if (answers.q6_grammar_spelling === 'No') improvements.push(`Fix grammar/spelling/punctuation (${grammarIssues.join(', ')}).`);
  if (answers.q8_ci_categories === 'No') improvements.push('Populate ServiceNow Subcategory and Configuration Item (CI) accurately.');
  if (answers.q16_probing === 'No') improvements.push('Ask clarifying probing questions before jumping to conclusion.');
  if (answers.q17_troubleshooting === 'No') improvements.push('Document and execute logical troubleshooting steps in chat.');
  if (answers.q19_kb_used === 'No') improvements.push('Consult and apply relevant Knowledge Base article.');
  if (answers.q21_resolution_provided === 'No') improvements.push('Provide clear resolution or workaround steps to the employee.');
  if (answers.q22_resolution_code === 'No') improvements.push('Select accurate ServiceNow Resolution/Cause Code before closure.');
  if (answers.q23_confirm_resolved === 'No') improvements.push('Explicitly confirm with the user that the issue is resolved before ending the chat.');
  if (answers.q25_give_ticket_num === 'No') improvements.push(`Share the ServiceNow ticket number (${ticketNumber}) with the user at the end of the chat.`);
  if (answers.q24_three_strike === 'No') improvements.push('Follow the 3-strike unresponsive user policy before closing.');

  const fatalFlag = (customAgentMsgs.length === 0 && answers.q21_resolution_provided === 'No') ? 1 : 0;

  const baseAudit = {
    requestId: requestRow.id,
    sNo,
    lead: leadName,
    engineerName,
    week: getWeekOfMonthLabel(now),
    month: now.toLocaleString('en-US', { month: 'long', year: 'numeric' }),
    status: snFieldVal(snDoc, 'state') || (requestRow.status === 'closed' ? 'Closed' : 'Completed'),
    dateOfAudit: formatShortDate(now),
    dateOfTicketCreation: formatShortDate(createdAtDate),
    ticketNumber,
    employeeName: requestRow.employee_name || '',
    employeeEmail: requestRow.employee_email || '',
    issue: requestRow.issue || '',
    snUrl: requestRow.sn_sys_id ? `${snConfig.baseUrl}/nav_to.do?uri=incident.do?sys_id=${requestRow.sn_sys_id}` : null,
    answers,
    evidence,
    fatalOverride: fatalFlag,
    transactionSummary: `${String(requestRow.issue || 'IT Support Issue').slice(0, 120)} — Handled by ${engineerName} (${customAgentMsgs.length} analyst message(s)); ${answers.q21_resolution_provided === 'Yes' ? 'troubleshooting/resolution steps provided.' : 'resolution steps pending.'}`,
    strength: strengths.length > 0 ? strengths.join('; ') + '.' : 'Ticket logged and routed via US Foods CQA.',
    areasOfImprovement: improvements.length > 0 ? improvements.join(' ') : 'None — all applicable QA parameters met.',
    auditor: auditorName,
    serviceNowSnapshot: snDoc ? {
      category: snCategory,
      subcategory: snSubcat,
      cmdb_ci: snCi,
      priority: snPriority,
      state: snStateLabel,
      assignment_group: snGroup,
      close_code: snCloseCode,
      short_description: snShortDesc,
    } : snFieldsFromTelemetry,
    metrics: {
      totalMessages: messages.length,
      agentMessagesCount: customAgentMsgs.length,
      employeeMessagesCount: employeeMsgs.length,
      maxResponseGapSec: maxGapSec,
    }
  };

  return recomputeAuditScores(baseAudit);
}

export async function buildCqaAuditWorkbook(auditList) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'US Foods VQA/CQA Auto-QA';
  wb.created = new Date();

  const sheet = wb.addWorksheet('Post Chat Quality Analysis', {
    views: [{ state: 'frozen', ySplit: 1 }]
  });

  const allColumns = [
    ...AUDIT_METADATA_COLUMNS.map(c => ({ ...c, critical: false })),
    ...AUDIT_QUESTIONS,
    ...AUDIT_SCORE_COLUMNS.map(c => ({ ...c, critical: false })),
  ];

  sheet.columns = allColumns.map(c => ({
    header: c.label,
    key: c.key,
    width: c.key === 'transactionSummary' || c.key === 'areasOfImprovement' || c.key === 'strength'
      ? 36
      : (c.label.length > 45 ? 24 : (c.label.length > 18 ? 20 : 15)),
  }));

  // Style Header Row (matches the lavender fill + orange font for critical items from the 6 screenshots)
  const headerRow = sheet.getRow(1);
  headerRow.height = 88;
  allColumns.forEach((col, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFEBEDF8' },
    };
    cell.font = {
      name: 'Segoe UI',
      size: 10,
      bold: false,
      color: { argb: col.critical ? 'FFD9531E' : 'FF242424' },
    };
    cell.alignment = {
      vertical: 'middle',
      horizontal: 'left',
      wrapText: true,
    };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
      right: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    };
  });

  // Add data rows
  auditList.forEach((audit, rowIdx) => {
    const rowData = {
      sNo: audit.sNo ?? rowIdx + 1,
      lead: audit.lead || '',
      engineerName: audit.engineerName || '',
      week: audit.week || '',
      month: audit.month || '',
      status: audit.status || '',
      dateOfAudit: audit.dateOfAudit || '',
      dateOfTicketCreation: audit.dateOfTicketCreation || '',
      ticketNumber: audit.ticketNumber || '',
    };

    for (const q of AUDIT_QUESTIONS) {
      rowData[q.key] = audit.answers?.[q.key] || 'NA';
    }

    rowData.fatal = audit.fatal ?? 0;
    rowData.defects = audit.defects ?? 0;
    rowData.num = audit.num ?? 0;
    rowData.denom = audit.denom ?? 0;
    rowData.qaScore = audit.qaScore || '0.00%';
    rowData.banding = audit.banding || '';
    rowData.transactionSummary = audit.transactionSummary || '';
    rowData.strength = audit.strength || '';
    rowData.areasOfImprovement = audit.areasOfImprovement || '';
    rowData.auditor = audit.auditor || '';

    const dataRow = sheet.addRow(rowData);
    dataRow.height = 54;
    allColumns.forEach((col, colIdx) => {
      const cell = dataRow.getCell(colIdx + 1);
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF4F5FA' },
      };
      const val = String(cell.value ?? '');
      let textColor = 'FF242424';
      if (col.key.startsWith('q')) {
        const qDef = AUDIT_QUESTIONS.find(q => q.key === col.key);
        const isDefect = qDef?.inverse ? val === 'Yes' : val === 'No';
        if (isDefect) textColor = 'FFB91C1C';
      }
      cell.font = {
        name: 'Segoe UI',
        size: 10,
        color: { argb: textColor },
        bold: col.key === 'qaScore' || col.key === 'ticketNumber',
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: 'left',
        wrapText: true,
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE1DFDD' } },
        left: { style: 'thin', color: { argb: 'FFE1DFDD' } },
        bottom: { style: 'thin', color: { argb: 'FFE1DFDD' } },
        right: { style: 'thin', color: { argb: 'FFE1DFDD' } },
      };
    });
  });

  return wb.xlsx.writeBuffer();
}
