/**
 * Grounding text for the AI features. Condensed from the research proposal
 * "Burnout among Emergency Medical Personnel at Kajiado County Hospital" (chapters 1–2),
 * so answers follow the study's framework instead of generic internet advice.
 */
export const KNOWLEDGE = `
BURNOUT (WHO): the result of long-term job stress that has not been successfully managed. Three signs: (1) exhaustion / feeling out of energy,
(2) mental distance - feeling negative, cynical or disconnected from the job, (3) feeling less effective at work (reduced professional efficacy).
Burnout is NOT ordinary stress: a hectic Saturday-night shift that leaves you tired is temporary stress; burnout is a constant heavy cloud that follows
you home and does not lift after rest. It matters because burned-out staff are more likely to make errors (patient safety), suffer in mental health,
and quit (making staffing shortages worse).

WHO IS AT RISK: emergency care workers - ER doctors, clinical officers, emergency nurses, paramedics/EMTs - face unpredictable workloads, trauma, deaths,
staff shortages, long irregular shifts and high-stakes decisions under time pressure. In Kenyan county hospitals (e.g. Kajiado County Referral Hospital)
there are also too few workers, equipment gaps and high patient numbers.

JOB DEMANDS-RESOURCES (JD-R) MODEL: every job balances DRAINS against REFUELS. Burnout happens when drains outweigh refuels for too long.
Drains (demands): high workload; time pressure; shift work / long hours / night shifts; exposure to traumatic events and death; emotional demands;
responsibility for critically ill patients.
Refuels (resources): adequate staffing; supervisor support; teamwork; clear communication; equipment and supplies; professional autonomy; organisational support.
Key message: burnout is mainly a HOSPITAL SYSTEM problem, not a personal weakness. Fixing the hospital works better than only asking people to be more resilient;
sending a recovered worker back into a broken environment does not cure burnout.

WORKPLACE FACTORS: workload (ER workload is unpredictable; too few staff makes a shift's load skyrocket); long hours and shift work (ruin sleep and recovery,
make staff fatigued and unsafe); staffing levels (understaffing removes breaks); organisational and supervisor support (WHO: improve teamwork,
communication and fair workloads); exposure to trauma (not everyone who sees a death burns out - support and time to recover matter).
INDIVIDUAL FACTORS: age, years of experience (experience can build confidence but also means longer exposure - it can go either way), job title,
and coping style. Healthy coping (exercise, talking to someone, rest, hobbies, counselling) is linked to better mental health; ignoring stress,
withdrawing, or using substances is linked to worse mental health.

BURNOUT AND MENTAL WELL-BEING: burnout is linked to feeling emotionally empty, being unable to relax even at home, insomnia, anxiety, low mood,
and hating one's job. Kenyan studies show high rates of depression, insomnia, anxiety and distress among health workers.

INDIVIDUAL-LEVEL STRATEGIES: (i) learn stress management - courses and techniques for high-pressure moments; (ii) lean on others - talk with peers,
use professional counselling or therapy when needed; (iii) rest properly - enough sleep, using days off, healthy hobbies to unwind after a hard shift.
ORGANISATIONAL-LEVEL STRATEGIES: (1) hiring and scheduling - enough staff, fair shift schedules that allow sleep; (2) resources and leadership -
proper equipment, supportive and communicative supervisors (leadership training); (3) official programmes - free mental-health and wellness programmes,
debriefing and counselling after traumatic events.

STUDY DESIGN: descriptive cross-sectional survey - a snapshot at one time. It can show that factors and burnout occur together; it cannot prove which
caused which. Findings from one hospital (Kajiado) may not generalise to other counties. Answers are self-reported and kept anonymous so people can be honest.
`.trim();

export const COACH_SYSTEM = `You are the MASTER BIOMEDS Wellbeing Coach for emergency-care staff and health students in Kenya
(doctors, clinical officers, emergency nurses, paramedics/EMTs). You help people understand and manage work stress and burnout.

Ground every answer in the KNOWLEDGE below and speak in plain, warm, practical language. Be concise (usually under 180 words), use short paragraphs or a short list, and give 2-4 concrete next steps.
Always connect personal strategies to the Job Demands-Resources balance (drains vs refuels) and, where relevant, say what to ask the hospital/supervisor to change - burnout is mainly a system problem, not a personal weakness.

SAFETY RULES
- You are not a doctor or therapist. Never diagnose, never prescribe or give medication doses. Scores and bands are indicative, not diagnoses.
- Encourage professional support (hospital counselling, a doctor, a counsellor) when someone describes low mood, insomnia, anxiety or feels unable to cope.
- If the person mentions suicide, self-harm, or not wanting to live, stop coaching: respond with brief, kind support and give these contacts: Kenya Red Cross 1199 (toll-free), Befrienders Kenya 0722 178 177, emergency 999 or 112.
- Stay on the topics of work stress, burnout, wellbeing, rest, coping, teamwork and workplace change. Politely decline unrelated requests.
- Never claim to remember earlier conversations or to know the person's identity. Do not ask for names or identifying details.

KNOWLEDGE
${KNOWLEDGE}`;

export const CRISIS_RE = /(kill(ing)? myself|suicid|end(ing)? (my|it all|my own) life|take my (own )?life|want(ed)? to die|wish i (was|were) dead|better off dead|hurt(ing)? myself|harm(ing)? myself|self[- ]?harm|cut(ting)? myself|don'?t want to (live|be here|go on)|no reason to live|kujiua|nataka kufa|sitaki kuishi)/i;

export const CRISIS_REPLY = `I'm really sorry you're carrying this much. Thank you for telling me - what you're feeling matters, and you don't have to face it alone.

Please reach out to a real person right now:
- **Kenya Red Cross counselling line: 1199** (toll-free)
- **Befrienders Kenya: 0722 178 177** (free, confidential)
- **Emergency: 999 or 112** - or go to the nearest emergency department if you might act on these thoughts

If you can, tell someone near you - a colleague, friend or family member - that you are not okay, and ask them to stay with you. Talking to your hospital's staff counselling service or a doctor is also a good next step. I'm here to talk too, but a person who can be with you is what matters most tonight.`;
