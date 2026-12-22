/** Offline diagnostic arm. Keep the vendor's official prompt and historical pins intact. */
import { sha256Digest } from "../src/contracts/index.ts";
import { prepareReading } from "../src/evaluation/report-reading.ts";
import { answerInstruction, inspectAnswer } from "../src/evaluation/reading-answer.ts";
import { glmModel } from "./glm-format.ts";
import { ensure } from "./hotpot-common.ts";
import { largeModel } from "./hotpot-reader.ts";

export interface MatchedInput {
  readonly id: string;
  readonly report: string;
  readonly question: string;
  readonly options: readonly string[];
}

const positional = [
  /\b(?:all|none|both|either|any)\s+(?:of\s+)?(?:the\s+)?(?:preceding|following|previous)\b/i,
  /\b(?:[Aa]ll|[Ee]verything)\s+(?:but|except)\s+[A-F]\b/,
  /\b(?:first|second|third|fourth|fifth|sixth|last)\s+(?:and|or)\s+(?:the\s+)?(?:first|second|third|fourth|fifth|sixth|last)\b/i,
  /\b(?:all|none|both|either|any)\s+(?:of\s+)?(?:the\s+)?(?:above|below|these options)\b/i,
  /\b(?:options?|choices?|answers?)\s+[A-F]\b|\b(?<!vitamin )[A-F]\s*(?:\b(?:and|or|nor)\b|&|,|\/)\s*[A-F]\b/i,
  /\b(?:first|second|third|fourth|fifth|sixth|last|previous|next|above|below)\s+(?:(?:two|three|four|five|\d+)\s+)?(?:options?|choices?|answers?)\b/i,
  /\([A-F]\)|\b(?:[Oo]nly [A-F]|[A-F] only)\b/,
];

const numbers = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const count = numbers.join("|") + "|\\d+";
const command = "\\b(?:pick|select|choose|which)\\s+(?:(?:the|exactly|only|any|best|top|either|correct)\\s+){0,3}";
const explicit = new RegExp(command + "(" + count + ")\\b", "gi");
const ambiguous = new RegExp(command + "(?:" +
  "(?:at least|at most|up to|between|more than|fewer than|no more than|no fewer than)\\s+|[-−]\\d|" +
  "(?:" + count + ")\\b\\s*(?:\\+|\\(?(?:[-–—/,]|or|to|through|\\.)\\s*" +
  "(?:more|fewer|less|both|multiple|" + count + ")\\b))", "i");

const alternative = new RegExp(command + "(?:from\\s+)?(?:"+count+")\\b" +
  "(?:\\(s\\)|\\s+at (?:least|most)\\b|(?:\\s+[a-z]+){0,3},?\\s+(?:or|to)\\s+(?:"+count+"|more|fewer|both|multiple)\\b)", "i");
const suffix = new RegExp("\\(\\s*("+count+")\\s+(?:correct\\s+)?(?:answers?|options?|choices?)\\s*\\)", "gi");
const measurement = /^(?:[-‑][a-z]|\s+(?:mg|kg|g|lb|oz|ml|l|cm|km|mm|ft|mph|kmh|hz|gb|mb|kb|percent)\b|%)/i;

export function visible(question: string, options: readonly string[]) {
  // Normalize only the validation copy. The scheduled question stays byte-for-byte intact.
  const cleaned = question.replace(/\s+/g, " ")
    .replace(/\b\d+(?:\.\d+)?\s*(?:mg|kg|g|lb|oz|ml|l|cm|km|mm|ft|mph|kmh|hz|gb|mb|kb|percent)\b/gi,"measurement")
    .replace(new RegExp("\\b("+numbers.join("|")+")\\s*\\((\\d+)\\)", "gi"), (_,word:string,digits:string)=>{
      ensure(numbers.indexOf(word.toLowerCase())===Number(digits),"Conflicting selection count");
      return word;
    });
  ensure(!ambiguous.test(cleaned) && !alternative.test(cleaned), "Ambiguous selection count");
  const normalized = cleaned.replace(suffix,"pick $1").replace(explicit, (match: string, value: string, at: number, full:string) => {
    // Drop the command in this copy so the underlying numeric reader also skips "pick 2-year ...".
    if (measurement.test(full.slice(at + match.length))) return value;
    const index = numbers.indexOf(value.toLowerCase());
    return "pick " + (index < 0 ? value : index);
  });
  return prepareReading({question:normalized, options, prompt:[normalized,...options].join("\n")});
}

export function prepareMatchedReading(item: MatchedInput) {
  return prepareMatchedSchedule([item]);
}

export function prepareMatchedSchedule(items: readonly MatchedInput[]) {
  // Seed only from the ordered public IDs. Alternate the opening arm separately
  // for odd and even widths so odd items' extra first turns cancel in pairs.
  const hash = sha256Digest(JSON.stringify(items.map(item=>item.id)));
  const seed = Number.parseInt(hash.slice(-2), 16);
  const nextFullFirst = [Boolean(seed & 1), Boolean(seed & 2)];
  return items.flatMap(item=>{
    ensure(Array.isArray(item.options), "Invalid reading input");
    const parity = item.options.length % 2;
    const fullFirst = nextFullFirst[parity]!;
    nextFullFirst[parity] = !fullFirst;
    return rotations(item, fullFirst);
  });
}

function rotations({id, report, question, options}: MatchedInput, fullFirst: boolean) {
  ensure(typeof id==="string" && id.trim() && typeof report==="string" && report.trim() &&
    typeof question==="string", "Invalid reading input");
  const reading = visible(question, options);
  const {labels} = reading;
  const instruction = answerInstruction(reading);
  const values = options.map(option=>option.slice(3).trim());
  ensure(![question,...values].some(text=>positional.some(pattern=>pattern.test(text))), "Exclude position-dependent wording");
  ensure(new Set(values).size===values.length, "Duplicate option text");

  // Start with a deterministic permutation. Across rotations each option occurs
  // exactly once at each position, including on questions with several answers.
  const permutation = labels.toSorted((a,b) =>
    sha256Digest(JSON.stringify([id,a])).localeCompare(sha256Digest(JSON.stringify([id,b]))));
  return labels.flatMap((_,i)=>{
    const order = [...permutation.slice(i), ...permutation.slice(0,i)];
    const displayed = order.map((original,j)=>labels[j]+") "+values[labels.indexOf(original)]);
    const arms = fullFirst === (i%2===0) ? ["full","control"] as const : ["control","full"] as const;
    return arms.map(arm=>{
      const messages = [
        {role:"system",content:instruction},
        {role:"user",content:JSON.stringify({report:arm==="full"?report:null,question,options:displayed})},
      ];
      const common = {messages, response_format:{type:"json_object"}, stream:false, max_tokens:256};
      return {
        id, arm, rotation:i, order, question, options:displayed,
        local:{...common, model:largeModel, reasoning_effort:"none", temperature:0},
        glm:{...common, model:glmModel, thinking:{type:"disabled"}, do_sample:false},
      };
    });
  });
}

export function readMatchedAnswer(
  row: ReturnType<typeof prepareMatchedReading>[number], text: string, finish: string | null,
) {
  const reading = visible(row.question,row.options);
  const {letters,diagnostics} = inspectAnswer(text,finish,reading,null,row.local.max_tokens);
  const reason = diagnostics.reason;
  if (reason) {
    const failure = reason==="wrapper"?"invalid-json":
      ["cutoff","incomplete","invalid-json","unavailable-option","count-mismatch"].includes(reason)?reason:"invalid-options";
    return {failure,letters:[]};
  }
  return {failure:null,letters:letters.map(letter=>row.order[reading.labels.indexOf(letter)]!).sort()};
}
