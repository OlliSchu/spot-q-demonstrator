import { literal, namedNode, variable, type RdfTerm } from "../rdf.js";
import type { FsFunctionCallExpression } from "../types.js";

const XSD = "http://www.w3.org/2001/XMLSchema#";

type TokenType =
  | "PREFIX_KW"
  | "AS_KW"
  | "BOOL"
  | "LPAREN"
  | "RPAREN"
  | "COMMA"
  | "IRIREF"
  | "PNAME"
  | "PNAME_NS"
  | "VAR"
  | "STRING"
  | "NUMBER"
  | "KEYWORD";

interface Token {
  type: TokenType;
  value: string;
  /** Absolute datatype IRI (from a `^^<iri>`) for typed string literals. */
  datatype?: string;
  /** Prefixed datatype name (from a `^^prefix:local`) for typed string literals. */
  datatypePrefixed?: string;
  /** Language tag for tagged string literals. */
  language?: string;
}

class FsFunctionCallParseError extends Error {}

/**
 * Tokenizes the restricted FS function-call grammar. Returns null when the
 * input contains a character sequence that cannot belong to the grammar, so the
 * caller can fall back to the full SPARQL parser.
 */
function tokenize(text: string): Token[] | null {
  const tokens: Token[] = [];
  let cursor = 0;
  const length = text.length;

  const matchAt = (pattern: RegExp): RegExpMatchArray | null => {
    pattern.lastIndex = cursor;
    const match = pattern.exec(text);
    return match && match.index === cursor ? match : null;
  };

  while (cursor < length) {
    const whitespace = matchAt(/\s+/y);
    if (whitespace) {
      cursor += whitespace[0].length;
      continue;
    }

    if (text[cursor] === "#") {
      const newline = text.indexOf("\n", cursor);
      cursor = newline === -1 ? length : newline;
      continue;
    }

    const keyword = matchAt(/[A-Za-z][A-Za-z0-9_]*(?![\w:])/y);
    if (keyword) {
      const word = keyword[0];
      const upper = word.toUpperCase();
      if (upper === "PREFIX") {
        tokens.push({ type: "PREFIX_KW", value: word });
      } else if (upper === "AS") {
        tokens.push({ type: "AS_KW", value: word });
      } else if (word === "true" || word === "false") {
        tokens.push({ type: "BOOL", value: word });
      } else {
        tokens.push({ type: "KEYWORD", value: word });
      }
      cursor += word.length;
      continue;
    }

    const iriRef = matchAt(/<[^<>"{}|^`\\\s]*>/y);
    if (iriRef) {
      tokens.push({ type: "IRIREF", value: iriRef[0].slice(1, -1) });
      cursor += iriRef[0].length;
      continue;
    }

    const stringLiteral = matchAt(/"((?:\\.|[^"\\])*)"/y);
    if (stringLiteral) {
      cursor += stringLiteral[0].length;
      const token: Token = {
        type: "STRING",
        value: unescapeString(stringLiteral[1]),
      };

      const datatype = matchAt(
        /\^\^\s*(?:<([^<>"{}|^`\\\s]*)>|([A-Za-z_][\w.-]*:[\w.\-%]*))/y,
      );
      if (datatype) {
        if (datatype[1] !== undefined) {
          token.datatype = datatype[1];
        } else {
          token.datatypePrefixed = datatype[2];
        }
        cursor += datatype[0].length;
      } else {
        const language = matchAt(/@([A-Za-z]+(?:-[A-Za-z0-9]+)*)/y);
        if (language) {
          token.language = language[1];
          cursor += language[0].length;
        }
      }

      tokens.push(token);
      continue;
    }

    const prefixedName = matchAt(/([A-Za-z_][\w.-]*):([\w.\-%]*)/y);
    if (prefixedName) {
      const local = prefixedName[2] ?? "";
      tokens.push({
        type: local.length === 0 ? "PNAME_NS" : "PNAME",
        value: prefixedName[0],
      });
      cursor += prefixedName[0].length;
      continue;
    }

    const variableToken = matchAt(/[?$]([A-Za-z_][\w]*)/y);
    if (variableToken) {
      tokens.push({ type: "VAR", value: variableToken[1] });
      cursor += variableToken[0].length;
      continue;
    }

    const numberToken = matchAt(
      /[+-]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?/y,
    );
    if (numberToken) {
      tokens.push({ type: "NUMBER", value: numberToken[0] });
      cursor += numberToken[0].length;
      continue;
    }

    const single = text[cursor];
    if (single === "(") {
      tokens.push({ type: "LPAREN", value: single });
      cursor += 1;
      continue;
    }
    if (single === ")") {
      tokens.push({ type: "RPAREN", value: single });
      cursor += 1;
      continue;
    }
    if (single === ",") {
      tokens.push({ type: "COMMA", value: single });
      cursor += 1;
      continue;
    }

    return null;
  }

  return tokens;
}

function unescapeString(value: string): string {
  return value.replace(/\\(.)/g, (_match, character: string) => {
    switch (character) {
      case "n":
        return "\n";
      case "t":
        return "\t";
      case "r":
        return "\r";
      default:
        return character;
    }
  });
}

function numericDatatype(value: string): string {
  if (/[eE]/.test(value)) {
    return `${XSD}double`;
  }
  if (value.includes(".")) {
    return `${XSD}decimal`;
  }
  return `${XSD}integer`;
}

/**
 * Parses the FS pseudo-SPARQL function-call grammar used inside FS SERVICE
 * blocks:
 *
 *   FunctionCall "AS" Variable
 *   FunctionCall "AS" "(" Variable+ ")"
 *
 * Returns null when the text is not in this grammar (e.g. a regular SELECT
 * body), and throws when it is clearly the grammar but malformed.
 */
export function parseFsFunctionCall(
  text: string,
  prefixes: Record<string, string>,
): FsFunctionCallExpression | null {
  const tokens = tokenize(text);
  if (!tokens) {
    return null;
  }

  const localPrefixes: Record<string, string> = { ...prefixes };
  let position = 0;

  const peek = (): Token | undefined => tokens[position];

  const resolvePrefixed = (token: Token): string => {
    const separator = token.value.indexOf(":");
    const prefix = token.value.slice(0, separator);
    const local = token.value.slice(separator + 1);
    const namespace = localPrefixes[prefix];
    if (namespace === undefined) {
      throw new FsFunctionCallParseError(
        `Unknown prefix '${prefix}:' in FS function call`,
      );
    }
    return `${namespace}${local}`;
  };

  // Optional inline PREFIX declarations.
  while (peek()?.type === "PREFIX_KW") {
    position += 1;
    const namespaceToken = tokens[position];
    const iriToken = tokens[position + 1];
    if (namespaceToken?.type !== "PNAME_NS" || iriToken?.type !== "IRIREF") {
      throw new FsFunctionCallParseError("Malformed PREFIX declaration");
    }
    const prefix = namespaceToken.value.slice(0, -1);
    localPrefixes[prefix] = iriToken.value;
    position += 2;
  }

  const head = peek();
  if (!head || (head.type !== "IRIREF" && head.type !== "PNAME")) {
    // Not a function call (e.g. SELECT/ASK/VALUES/...): not our grammar.
    return null;
  }
  if (tokens[position + 1]?.type !== "LPAREN") {
    return null;
  }

  // From here we are committed to the FS function-call grammar.
  const functionIri =
    head.type === "IRIREF" ? head.value : resolvePrefixed(head);
  position += 2; // consume function IRI and "(".

  const args: RdfTerm[] = [];
  if (peek()?.type !== "RPAREN") {
    for (;;) {
      args.push(parseArgument());
      const separator = peek();
      if (separator?.type === "COMMA") {
        position += 1;
        continue;
      }
      break;
    }
  }

  if (peek()?.type !== "RPAREN") {
    throw new FsFunctionCallParseError(
      "Expected ')' to close FS function arguments",
    );
  }
  position += 1;

  if (peek()?.type !== "AS_KW") {
    throw new FsFunctionCallParseError("Expected 'AS' after FS function call");
  }
  position += 1;

  const { outputVariables, outputForm } = parseOutputs();

  if (position !== tokens.length) {
    throw new FsFunctionCallParseError(
      "Unexpected trailing tokens after FS function call",
    );
  }

  return { functionIri, args, outputVariables, outputForm };

  function parseArgument(): RdfTerm {
    const token = peek();
    if (!token) {
      throw new FsFunctionCallParseError("Unexpected end of FS arguments");
    }

    if (token.type === "VAR") {
      position += 1;
      return variable(token.value);
    }
    if (token.type === "IRIREF") {
      position += 1;
      return namedNode(token.value);
    }
    if (token.type === "PNAME") {
      position += 1;
      return namedNode(resolvePrefixed(token));
    }
    if (token.type === "STRING") {
      position += 1;
      if (token.language) {
        return literal(token.value, token.language);
      }
      if (token.datatype !== undefined) {
        return literal(token.value, namedNode(token.datatype));
      }
      if (token.datatypePrefixed !== undefined) {
        const datatype = resolvePrefixed({
          type: "PNAME",
          value: token.datatypePrefixed,
        });
        return literal(token.value, namedNode(datatype));
      }
      return literal(token.value);
    }
    if (token.type === "NUMBER") {
      position += 1;
      return literal(token.value, namedNode(numericDatatype(token.value)));
    }
    if (token.type === "BOOL") {
      position += 1;
      return literal(token.value, namedNode(`${XSD}boolean`));
    }

    throw new FsFunctionCallParseError(
      `Unsupported FS argument token '${token.value}'`,
    );
  }

  function parseOutputs(): {
    outputVariables: string[];
    outputForm: "scalar" | "table";
  } {
    const token = peek();
    if (token?.type === "LPAREN") {
      position += 1;
      const outputVariables: string[] = [];
      while (peek()?.type === "VAR") {
        outputVariables.push((peek() as Token).value);
        position += 1;
      }
      if (peek()?.type !== "RPAREN") {
        throw new FsFunctionCallParseError(
          "Expected ')' to close FS output variable list",
        );
      }
      position += 1;
      if (outputVariables.length === 0) {
        throw new FsFunctionCallParseError(
          "FS table-valued output requires at least one variable",
        );
      }
      return { outputVariables, outputForm: "table" };
    }

    if (token?.type === "VAR") {
      position += 1;
      return { outputVariables: [token.value], outputForm: "scalar" };
    }

    throw new FsFunctionCallParseError(
      "Expected output variable(s) after 'AS' in FS function call",
    );
  }
}
