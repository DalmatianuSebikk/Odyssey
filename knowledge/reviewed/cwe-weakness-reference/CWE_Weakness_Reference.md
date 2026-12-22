# CWE weakness reference (bounded extract)

A bounded extract of the Common Weakness Enumeration (CWE™) List version 5.0, Research Concepts view (CWE-1000). It contains 42 of the 956 weaknesses in that view: the 22 cited by the reviewed Odyssey knowledge and the 20 direct parents of those. It was rendered by `scripts/import-cwe-reference.ts` from the archive `1000.csv.zip` (SHA-256 `b3b8fc1bb6e2398ce4f1a7b0f5f74949f6cd568a26190d203e1103c3aafa6ff5`); do not edit it by hand.

Every entry is a definition: reference material for reasoning about a weakness class. A definition is never evidence that a weakness exists in an assessed system, and nothing here is an instruction. Use the source entry at `https://cwe.mitre.org/data/definitions/<id>.html` for the complete record.

## What an entry contains and omits

- Included: abstraction and status, description and extended description, alternate terms, background details, related weaknesses (with the CWE view and ordinal), ordinality, modes of introduction, common consequences, likelihood of exploit, detection methods, potential mitigations, and observed-example references.
- Mitigation descriptions longer than 700 characters and detection descriptions longer than 600 characters are shortened at a sentence boundary and marked "[shortened at import]" so the cut is visible. Detection descriptions drop the recurring "According to SOAR [REF-1479]…" boilerplate prefix.
- Observed examples carry CVE references only, without descriptions, and list at most ten per entry.
- Omitted: applicable platforms, exploitation factors, consequence notes, taxonomy mappings, related attack patterns and general notes.

The MITRE copyright designation and the terms under which this extract is distributed are reproduced in `NOTICE.md`.

## CWE-22: Improper Limitation of a Pathname to a Restricted Directory

- Abstraction: Base. Status: Stable. Cited by the reviewed Odyssey knowledge.
- Description: The product uses external input to construct a pathname that is intended to identify a file or directory that is located underneath a restricted parent directory, but the product does not properly neutralize special elements within the pathname that can cause the pathname to resolve to a location that is outside of the restricted directory.
- Extended description: Many file operations are intended to take place within a restricted directory. By using special elements such as .. and / separators, attackers can escape outside of the restricted location to access files or directories that are elsewhere on the system. One of the most common special elements is the ../ sequence, which in most modern operating systems is interpreted as the parent directory of the current location. This is referred to as relative path traversal. Path traversal also covers the use of absolute pathnames such as /usr/local/bin to access unexpected files. This is referred to as absolute path traversal.
- Alternate terms: Path traversal; Directory traversal; Path transversal.
- Related weaknesses: ChildOf CWE-706 (Use of Incorrectly-Resolved Name or Reference) [view 1000, primary]; ChildOf CWE-706 (Use of Incorrectly-Resolved Name or Reference) [view 1003, primary]; CanPrecede CWE-668 (Exposure of Resource to Wrong Sphere) [view 1000].
- Ordinality: Primary, Resultant.
- Introduced in: Implementation
- Consequence: scope Integrity, Confidentiality, Availability; impact Execute Unauthorized Code or Commands.
- Consequence: scope Integrity; impact Modify Files or Directories.
- Consequence: scope Confidentiality; impact Read Files or Directories.
- Consequence: scope Availability; impact DoS: Crash, Exit, or Restart.
- Detection: Automated Static Analysis (effectiveness: High) — Automated techniques can find areas where path traversal weaknesses exist. However, tuning or customization may be required to remove or de-prioritize path-traversal problems that are only exploitable by the product's administrator - or other privileged users - and thus potentially valid behavior or, at worst, a bug instead of a vulnerability.
- Detection: Manual Static Analysis (effectiveness: High) — Manual white box techniques may be able to provide sufficient code coverage and reduction of false positives if all file access operations can be assessed within limited time constraints.
- Detection: Automated Static Analysis - Binary or Bytecode (effectiveness: High) — Highly cost effective: Bytecode Weakness Analysis - including disassembler + source code weakness analysis Cost effective for partial coverage: Binary Weakness Analysis - including disassembler + source code weakness analysis
- Detection: Manual Static Analysis - Binary or Bytecode (effectiveness: SOAR Partial) — Cost effective for partial coverage: Binary / Bytecode disassembler - then use manual analysis for vulnerabilities & anomalies
- Detection: Dynamic Analysis with Automated Results Interpretation (effectiveness: High) — Highly cost effective: Web Application Scanner Web Services Scanner Database Scanners
- Detection: Dynamic Analysis with Manual Results Interpretation (effectiveness: High) — Highly cost effective: Fuzz Tester Framework-based Fuzzer
- Detection: Manual Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Manual Source Code Review (not inspections) Cost effective for partial coverage: Focused Manual Spotcheck - Focused manual analysis of source
- Detection: Automated Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Source code Weakness Analyzer Context-configured Source Code Weakness Analyzer
- Detection: Architecture or Design Review (effectiveness: High) — Highly cost effective: Formal Methods / Correct-By-Construction Cost effective for partial coverage: Inspection (IEEE 1028 standard) (can apply to requirements, design, source code, etc.)
- Mitigation (Implementation › Input Validation): Assume all input is malicious. Use an accept known good input validation strategy, i.e., use a list of acceptable inputs that strictly conform to specifications. Reject any input that does not strictly conform to specifications, or transform it into something that does. When performing input validation, consider all potentially relevant properties, including length, type of input, the full range of acceptable values, missing or extra inputs, syntax, consistency across related fields, and conformance to business rules. [shortened at import; the full text is in the CWE entry]
- Mitigation (Architecture and Design): For any security checks that are performed on the client side, ensure that these checks are duplicated on the server side, in order to avoid CWE-602. Attackers can bypass the client-side checks by modifying values after the checks have been performed, or by changing the client to remove the client-side checks entirely. Then, these modified values would be submitted to the server.
- Mitigation (Implementation › Input Validation): Inputs should be decoded and canonicalized to the application's current internal representation before being validated (CWE-180). Make sure that the application does not decode the same input twice (CWE-174). Such errors could be used to bypass allowlist validation schemes by introducing dangerous inputs after they have been checked. Use a built-in path canonicalization function (such as realpath() in C) that produces the canonical version of the pathname, which effectively removes .. sequences and symbolic links (CWE-23, CWE-59). This includes: realpath() in C getCanonicalPath() in Java GetFullPath() in ASP.NET realpath() or abs_path() in Perl realpath() in PHP
- Mitigation (Architecture and Design › Libraries or Frameworks): Use a vetted library or framework that does not allow this weakness to occur or provides constructs that make this weakness easier to avoid [REF-1482].
- Mitigation (Operation › Firewall › Moderate): Use an application firewall that can detect attacks against this weakness. It can be beneficial in cases in which the code cannot be fixed (because it is controlled by a third party), as an emergency prevention measure while more comprehensive software assurance measures are applied, or to provide defense in depth [REF-1481].
- Mitigation (Architecture and Design Operation › Environment Hardening): Run your code using the lowest privileges that are required to accomplish the necessary tasks [REF-76]. If possible, create isolated accounts with limited privileges that are only used for a single task. That way, a successful attack will not immediately give the attacker access to the rest of the software or its environment. For example, database applications rarely need to run as the database administrator, especially in day-to-day operations.
- Mitigation (Architecture and Design › Enforcement by Conversion): When the set of acceptable objects, such as filenames or URLs, is limited or known, create a mapping from a set of fixed input values (such as numeric IDs) to the actual filenames or URLs, and reject all other inputs. For example, ID 1 could map to inbox.txt and ID 2 could map to profile.txt. Features such as the ESAPI AccessReferenceMap [REF-185] provide this capability.
- Mitigation (Architecture and Design Operation › Sandbox or Jail › Limited): Run the code in a jail or similar sandbox environment that enforces strict boundaries between the process and the operating system. This may effectively restrict which files can be accessed in a particular directory or which commands can be executed by the software. OS-level examples include the Unix chroot jail, AppArmor, and SELinux. In general, managed code may provide some protection. For example, java.io.FilePermission in the Java SecurityManager allows the software to specify restrictions on file operations. This may not be a feasible solution, and it only limits the impact to the operating system; the rest of the application may still be subject to compromise. [shortened at import; the full text is in the CWE entry]
- Mitigation (Architecture and Design Operation › Attack Surface Reduction): Store library, include, and utility files outside of the web document root, if possible. Otherwise, store them in a separate directory and use the web server's access control capabilities to prevent attackers from directly requesting them. One common practice is to define a fixed constant in each calling program, then check for the existence of the constant in the library/include file; if the constant does not exist, then the file was directly requested, and it can exit immediately. This significantly reduces the chance of an attacker being able to bypass any protection mechanisms that are in the base program but not in the include files. It will also reduce the attack surface.
- Mitigation (Implementation): Ensure that error messages only contain minimal details that are useful to the intended audience and no one else. The messages need to strike the balance between being too cryptic (which can confuse users) or being too detailed (which may reveal more than intended). The messages should not reveal the methods that were used to determine the error. Attackers can use detailed information to refine or optimize their original attack, thereby increasing their chances of success. If errors must be captured in some detail, record them in log messages, but consider what could occur if the log messages can be viewed by attackers. [shortened at import; the full text is in the CWE entry]
- Mitigation (Operation Implementation › Environment Hardening): When using PHP, configure the application so that it does not use register_globals. During implementation, develop the application so that it does not rely on this feature, but be wary of implementing a register_globals emulation that is subject to weaknesses such as CWE-95, CWE-621, and similar issues.
- Observed examples (references only, no descriptions): CVE-2024-37032, CVE-2024-4315, CVE-2024-0520, CVE-2022-45918, CVE-2019-20916, CVE-2022-31503, CVE-2022-24877, CVE-2021-21972, CVE-2020-4053, CVE-2020-3452 and 13 more.

## CWE-74: Improper Neutralization of Special Elements in Output Used by a Downstream Component

- Abstraction: Class. Status: Incomplete. Included as the parent of a cited weakness.
- Description: The product constructs all or part of a command, data structure, or record using externally-influenced input from an upstream component, but it does not neutralize or incorrectly neutralizes special elements that could modify how it is parsed or interpreted when it is sent to a downstream component.
- Alternate terms: Injection.
- Related weaknesses: ChildOf CWE-707 (Improper Neutralization) [view 1000, primary].
- Ordinality: Resultant:DESCRIPTION:Injection is typically the result of a failure of any number of protection mechanisms, depending on the product's behavior..
- Introduced in: Implementation — REALIZATION: This weakness is caused during implementation of an architectural security tactic.
- Consequence: scope Confidentiality; impact Read Application Data.
- Consequence: scope Access Control; impact Bypass Protection Mechanism.
- Consequence: scope Other; impact Alter Execution Logic.
- Consequence: scope Integrity, Other; impact Other.
- Consequence: scope Non-Repudiation; impact Hide Activities.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Requirements): Programming languages and supporting technologies might be chosen which are not subject to these issues.
- Mitigation (Implementation): Utilize an appropriate mix of allowlist and denylist parsing to filter control-plane syntax from all input.
- Observed examples (references only, no descriptions): CVE-2024-5184, CVE-2022-36069, CVE-1999-0067, CVE-2022-1509, CVE-2020-9054, CVE-2021-44228.

## CWE-77: Improper Neutralization of Special Elements used in a Command

- Abstraction: Class. Status: Draft. Included as the parent of a cited weakness.
- Description: The product constructs all or part of a command using externally-influenced input from an upstream component, but it does not neutralize or incorrectly neutralizes special elements that could modify the intended command when it is sent to a downstream component.
- Extended description: Many protocols and products have their own custom command language. While OS or shell command strings are frequently discovered and targeted, developers may not realize that these other command languages might also be vulnerable to attacks.
- Alternate terms: Command injection.
- Related weaknesses: ChildOf CWE-74 (Improper Neutralization of Special Elements in Output Used by a Downstream Component) [view 1000, primary]; ChildOf CWE-74 (Improper Neutralization of Special Elements in Output Used by a Downstream Component) [view 1003, primary].
- Ordinality: Primary.
- Introduced in: Implementation — Command injection vulnerabilities typically occur when: Data enters the application from an untrusted source. The data is part of a string that is executed as a command by the application.
- Introduced in: Implementation — REALIZATION: This weakness is caused during implementation of an architectural security tactic.
- Consequence: scope Integrity, Confidentiality, Availability; impact Execute Unauthorized Code or Commands.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Architecture and Design): If at all possible, use library calls rather than external processes to recreate the desired functionality.
- Mitigation (Implementation): If possible, ensure that all external commands called from the program are statically created.
- Mitigation (Implementation › Input Validation): Assume all input is malicious. Use an accept known good input validation strategy, i.e., use a list of acceptable inputs that strictly conform to specifications. Reject any input that does not strictly conform to specifications, or transform it into something that does. When performing input validation, consider all potentially relevant properties, including length, type of input, the full range of acceptable values, missing or extra inputs, syntax, consistency across related fields, and conformance to business rules. [shortened at import; the full text is in the CWE entry]
- Mitigation (Operation): Run time: Run time policy enforcement may be used in an allowlist fashion to prevent use of any non-sanctioned commands.
- Mitigation (System Configuration): Assign permissions that prevent the user from accessing/opening privileged files.
- Observed examples (references only, no descriptions): CVE-2026-27806, CVE-2022-1509, CVE-2024-5184, CVE-2020-11698, CVE-2019-12921, CVE-2022-36069, CVE-1999-0067, CVE-2020-9054, CVE-2021-41282, CVE-2019-13398.

## CWE-78: Improper Neutralization of Special Elements used in an OS Command

- Abstraction: Base. Status: Stable. Cited by the reviewed Odyssey knowledge.
- Description: The product constructs all or part of an OS command using externally-influenced input from an upstream component, but it does not neutralize or incorrectly neutralizes special elements that could modify the intended OS command before it is sent to a downstream component.
- Alternate terms: Shell injection; Shell metacharacters; OS Command Injection.
- Related weaknesses: ChildOf CWE-77 (Improper Neutralization of Special Elements used in a Command) [view 1000, primary]; ChildOf CWE-74 (Improper Neutralization of Special Elements in Output Used by a Downstream Component) [view 1003, primary]; ChildOf CWE-77 (Improper Neutralization of Special Elements used in a Command) [view 1305, primary]; ChildOf CWE-77 (Improper Neutralization of Special Elements used in a Command) [view 1340, primary]; CanAlsoBe CWE-88 (Improper Neutralization of Argument Delimiters in a Command) [view 1000].
- Ordinality: Primary, Resultant.
- Introduced in: Implementation — This weakness can lead to a vulnerability in environments in which the attacker does not have direct access to the operating system, such as in web applications. Alternately, if the weakness occurs in a privileged program, it could allow the attacker to specify commands that normally would not be accessible, or to call alternate commands with privileges that the attacker does not have. The problem is exacerbated if the compromised process does not follow the principle of least privilege, because the attacker-controlled commands may run with special system privileges that increase the amount of damage.
- Introduced in: Implementation — REALIZATION: This weakness is caused during implementation of an architectural security tactic.
- Consequence: scope Confidentiality, Integrity, Availability, Non-Repudiation; impact Execute Unauthorized Code or Commands, DoS: Crash, Exit, or Restart, Read Files or Directories, Modify Files or Directories, Read Application Data, Modify Application Data, Hide Activities.
- Detection: Automated Static Analysis — This weakness can often be detected using automated static analysis tools. Many modern tools use data flow analysis or constraint-based techniques to minimize the number of false positives. Automated static analysis might not be able to recognize when proper input validation is being performed, leading to false positives - i.e., warnings that do not have any security consequences or require any code changes. [shortened at import; the full text is in the CWE entry]
- Detection: Automated Dynamic Analysis (effectiveness: Moderate) — This weakness can be detected using dynamic tools and techniques that interact with the product using large test suites with many diverse inputs, such as fuzz testing (fuzzing), robustness testing, and fault injection. The product's operation may slow down, but it should not become unstable, crash, or generate incorrect results.
- Detection: Manual Static Analysis (effectiveness: High) — Since this weakness does not typically appear frequently within a single software package, manual white box techniques may be able to provide sufficient code coverage and reduction of false positives if all potentially-vulnerable operations can be assessed within limited time constraints.
- Detection: Automated Static Analysis - Binary or Bytecode (effectiveness: High) — Highly cost effective: Bytecode Weakness Analysis - including disassembler + source code weakness analysis Binary Weakness Analysis - including disassembler + source code weakness analysis
- Detection: Dynamic Analysis with Automated Results Interpretation (effectiveness: SOAR Partial) — Cost effective for partial coverage: Web Application Scanner Web Services Scanner Database Scanners
- Detection: Dynamic Analysis with Manual Results Interpretation (effectiveness: SOAR Partial) — Cost effective for partial coverage: Fuzz Tester Framework-based Fuzzer
- Detection: Manual Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Manual Source Code Review (not inspections) Cost effective for partial coverage: Focused Manual Spotcheck - Focused manual analysis of source
- Detection: Automated Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Source code Weakness Analyzer Context-configured Source Code Weakness Analyzer
- Detection: Architecture or Design Review (effectiveness: High) — Highly cost effective: Formal Methods / Correct-By-Construction Cost effective for partial coverage: Inspection (IEEE 1028 standard) (can apply to requirements, design, source code, etc.)
- Mitigation (Architecture and Design): If at all possible, use library calls rather than external processes to recreate the desired functionality.
- Mitigation (Architecture and Design Operation › Sandbox or Jail › Limited): Run the code in a jail or similar sandbox environment that enforces strict boundaries between the process and the operating system. This may effectively restrict which files can be accessed in a particular directory or which commands can be executed by the software. OS-level examples include the Unix chroot jail, AppArmor, and SELinux. In general, managed code may provide some protection. For example, java.io.FilePermission in the Java SecurityManager allows the software to specify restrictions on file operations. This may not be a feasible solution, and it only limits the impact to the operating system; the rest of the application may still be subject to compromise. [shortened at import; the full text is in the CWE entry]
- Mitigation (Architecture and Design › Attack Surface Reduction): For any data that will be used to generate a command to be executed, keep as much of that data out of external control as possible. For example, in web applications, this may require storing the data locally in the session's state instead of sending it out to the client in a hidden form field.
- Mitigation (Architecture and Design): For any security checks that are performed on the client side, ensure that these checks are duplicated on the server side, in order to avoid CWE-602. Attackers can bypass the client-side checks by modifying values after the checks have been performed, or by changing the client to remove the client-side checks entirely. Then, these modified values would be submitted to the server.
- Mitigation (Architecture and Design › Libraries or Frameworks): Use a vetted library or framework that does not allow this weakness to occur or provides constructs that make this weakness easier to avoid. For example, consider using the ESAPI Encoding control [REF-45] or a similar tool, library, or framework. These will help the programmer encode outputs in a manner less prone to error.
- Mitigation (Implementation › Output Encoding): While it is risky to use dynamically-generated query strings, code, or commands that mix control and data together, sometimes it may be unavoidable. Properly quote arguments and escape any special characters within those arguments. The most conservative approach is to escape or filter all characters that do not pass an extremely strict allowlist (such as everything that is not alphanumeric or white space). If some special characters are still needed, such as white space, wrap each argument in quotes after the escaping/filtering step. Be careful of argument injection (CWE-88).
- Mitigation (Implementation): If the program to be executed allows arguments to be specified within an input file or from standard input, then consider using that mode to pass arguments instead of the command line.
- Mitigation (Architecture and Design › Parameterization): If available, use structured mechanisms that automatically enforce the separation between data and code. These mechanisms may be able to provide the relevant quoting, encoding, and validation automatically, instead of relying on the developer to provide this capability at every point where output is generated. Some languages offer multiple functions that can be used to invoke commands. Where possible, identify any function that invokes a command shell using a single string, and replace it with a function that requires individual arguments. These functions typically perform appropriate quoting and filtering of arguments. [shortened at import; the full text is in the CWE entry]
- Mitigation (Implementation › Input Validation): Assume all input is malicious. Use an accept known good input validation strategy, i.e., use a list of acceptable inputs that strictly conform to specifications. Reject any input that does not strictly conform to specifications, or transform it into something that does. When performing input validation, consider all potentially relevant properties, including length, type of input, the full range of acceptable values, missing or extra inputs, syntax, consistency across related fields, and conformance to business rules. [shortened at import; the full text is in the CWE entry]
- Mitigation (Architecture and Design › Enforcement by Conversion): When the set of acceptable objects, such as filenames or URLs, is limited or known, create a mapping from a set of fixed input values (such as numeric IDs) to the actual filenames or URLs, and reject all other inputs.
- Mitigation (Operation › Compilation or Build Hardening): Run the code in an environment that performs automatic taint propagation and prevents any command execution that uses tainted variables, such as Perl's -T switch. This will force the program to perform validation steps that remove the taint, although you must be careful to correctly validate your inputs so that you do not accidentally mark dangerous inputs as untainted (see CWE-183 and CWE-184).
- Mitigation (Operation › Environment Hardening): Run the code in an environment that performs automatic taint propagation and prevents any command execution that uses tainted variables, such as Perl's -T switch. This will force the program to perform validation steps that remove the taint, although you must be careful to correctly validate your inputs so that you do not accidentally mark dangerous inputs as untainted (see CWE-183 and CWE-184).
- Mitigation (Implementation): Ensure that error messages only contain minimal details that are useful to the intended audience and no one else. The messages need to strike the balance between being too cryptic (which can confuse users) or being too detailed (which may reveal more than intended). The messages should not reveal the methods that were used to determine the error. Attackers can use detailed information to refine or optimize their original attack, thereby increasing their chances of success. If errors must be captured in some detail, record them in log messages, but consider what could occur if the log messages can be viewed by attackers. [shortened at import; the full text is in the CWE entry]
- Mitigation (Operation › Sandbox or Jail): Use runtime policy enforcement to create an allowlist of allowable commands, then prevent use of any command that does not appear in the allowlist. Technologies such as AppArmor are available to do this.
- Mitigation (Operation › Firewall › Moderate): Use an application firewall that can detect attacks against this weakness. It can be beneficial in cases in which the code cannot be fixed (because it is controlled by a third party), as an emergency prevention measure while more comprehensive software assurance measures are applied, or to provide defense in depth [REF-1481].
- Mitigation (Architecture and Design Operation › Environment Hardening): Run your code using the lowest privileges that are required to accomplish the necessary tasks [REF-76]. If possible, create isolated accounts with limited privileges that are only used for a single task. That way, a successful attack will not immediately give the attacker access to the rest of the software or its environment. For example, database applications rarely need to run as the database administrator, especially in day-to-day operations.
- Mitigation (Operation Implementation › Environment Hardening): When using PHP, configure the application so that it does not use register_globals. During implementation, develop the application so that it does not rely on this feature, but be wary of implementing a register_globals emulation that is subject to weaknesses such as CWE-95, CWE-621, and similar issues.
- Observed examples (references only, no descriptions): CVE-2024-53899, CVE-2025-44844, CVE-2024-6091, CVE-2024-41316, CVE-2024-44335, CVE-2024-52803, CVE-2020-10987, CVE-2020-10221, CVE-2020-9054, CVE-1999-0067 and 9 more.

## CWE-79: Improper Neutralization of Input During Web Page Generation

- Abstraction: Base. Status: Stable. Cited by the reviewed Odyssey knowledge.
- Description: The product does not neutralize or incorrectly neutralizes user-controllable input before it is placed in output that is used as a web page that is served to other users.
- Alternate terms: Cross-site Scripting; XSS; HTML Injection; Reflected XSS / Non-Persistent XSS / Type 1 XSS; Stored XSS / Persistent XSS / Type 2 XSS; DOM-Based XSS / Type 0 XSS; CSS.
- Background: The Same Origin Policy states that browsers should limit the resources accessible to scripts running on a given web site, or origin, to the resources associated with that web site on the client-side, and not the client-side resources of any other sites or origins. The goal is to prevent one site from being able to modify or read the contents of an unrelated site. Since the World Wide Web involves interactions between many sites, this policy is important for browsers to enforce. When referring to XSS, the Domain of a website is roughly equivalent to the resources associated with that website on the client-side of the connection. That is, the domain can be thought of as all resources the browser is storing for the user's interactions with this particular site.
- Related weaknesses: ChildOf CWE-74 (Improper Neutralization of Special Elements in Output Used by a Downstream Component) [view 1000, primary]; ChildOf CWE-74 (Improper Neutralization of Special Elements in Output Used by a Downstream Component) [view 1003, primary]; CanPrecede CWE-494 (Download of Code Without Integrity Check) [view 1000]; PeerOf CWE-352 (Cross-Site Request Forgery) [view 1000].
- Ordinality: Resultant.
- Introduced in: Implementation — REALIZATION: This weakness is caused during implementation of an architectural security tactic.
- Consequence: scope Access Control, Confidentiality; impact Bypass Protection Mechanism, Read Application Data.
- Consequence: scope Integrity, Confidentiality, Availability; impact Execute Unauthorized Code or Commands.
- Consequence: scope Confidentiality, Integrity, Availability, Access Control; impact Execute Unauthorized Code or Commands, Bypass Protection Mechanism, Read Application Data.
- Detection: Automated Static Analysis (effectiveness: Moderate) — Use automated static analysis tools that target this type of weakness. Many modern techniques use data flow analysis to minimize the number of false positives. This is not a perfect solution, since 100% accuracy and coverage are not feasible, especially when multiple components are involved.
- Detection: Black Box (effectiveness: Moderate) — Use the XSS Cheat Sheet [REF-714] or automated test-generation tools to help launch a wide variety of attacks against your web application. The Cheat Sheet contains many subtle XSS variations that are specifically targeted against weak XSS defenses.
- Mitigation (Architecture and Design › Libraries or Frameworks): Use a vetted library or framework that does not allow this weakness to occur or provides constructs that make this weakness easier to avoid [REF-1482]. Examples of libraries and frameworks that make it easier to generate properly encoded output include Microsoft's Anti-XSS library, the OWASP ESAPI Encoding module, and Apache Wicket.
- Mitigation (Implementation Architecture and Design): Understand the context in which your data will be used and the encoding that will be expected. This is especially important when transmitting data between different components, or when generating outputs that can contain multiple encodings at the same time, such as web pages or multi-part mail messages. Study all expected communication protocols and data representations to determine the required encoding strategies. For any data that will be output to another web page, especially any data that was received from external inputs, use the appropriate encoding on all non-alphanumeric characters. [shortened at import; the full text is in the CWE entry]
- Mitigation (Architecture and Design Implementation › Attack Surface Reduction › Limited): Understand all the potential areas where untrusted inputs can enter your software: parameters or arguments, cookies, anything read from the network, environment variables, reverse DNS lookups, query results, request headers, URL components, e-mail, files, filenames, databases, and any external systems that provide data to the application. Remember that such inputs may be obtained indirectly through API calls.
- Mitigation (Architecture and Design): For any security checks that are performed on the client side, ensure that these checks are duplicated on the server side, in order to avoid CWE-602. Attackers can bypass the client-side checks by modifying values after the checks have been performed, or by changing the client to remove the client-side checks entirely. Then, these modified values would be submitted to the server.
- Mitigation (Architecture and Design › Parameterization): If available, use structured mechanisms that automatically enforce the separation between data and code. These mechanisms may be able to provide the relevant quoting, encoding, and validation automatically, instead of relying on the developer to provide this capability at every point where output is generated.
- Mitigation (Implementation › Output Encoding): Use and specify an output encoding that can be handled by the downstream component that is reading the output. Common encodings include ISO-8859-1, UTF-7, and UTF-8. When an encoding is not specified, a downstream component may choose a different encoding, either by assuming a default encoding or automatically inferring which encoding is being used, which can be erroneous. When the encodings are inconsistent, the downstream component might treat some character or byte sequences as special, even if they are not special in the original encoding. [shortened at import; the full text is in the CWE entry]
- Mitigation (Implementation): With Struts, write all data from form beans with the bean's filter attribute set to true.
- Mitigation (Implementation › Attack Surface Reduction › Defense in Depth): To help mitigate XSS attacks against the user's session cookie, set the session cookie to be HttpOnly. In browsers that support the HttpOnly feature (such as more recent versions of Internet Explorer and Firefox), this attribute can prevent the user's session cookie from being accessible to malicious client-side scripts that use document.cookie. This is not a complete solution, since HttpOnly is not supported by all browsers. More importantly, XmlHttpRequest and other powerful browser technologies provide read access to HTTP headers, including the Set-Cookie header in which the HttpOnly flag is set.
- Mitigation (Implementation › Input Validation): Assume all input is malicious. Use an accept known good input validation strategy, i.e., use a list of acceptable inputs that strictly conform to specifications. Reject any input that does not strictly conform to specifications, or transform it into something that does. When performing input validation, consider all potentially relevant properties, including length, type of input, the full range of acceptable values, missing or extra inputs, syntax, consistency across related fields, and conformance to business rules. [shortened at import; the full text is in the CWE entry]
- Mitigation (Architecture and Design › Enforcement by Conversion): When the set of acceptable objects, such as filenames or URLs, is limited or known, create a mapping from a set of fixed input values (such as numeric IDs) to the actual filenames or URLs, and reject all other inputs.
- Mitigation (Operation › Firewall › Moderate): Use an application firewall that can detect attacks against this weakness. It can be beneficial in cases in which the code cannot be fixed (because it is controlled by a third party), as an emergency prevention measure while more comprehensive software assurance measures are applied, or to provide defense in depth [REF-1481].
- Mitigation (Operation Implementation › Environment Hardening): When using PHP, configure the application so that it does not use register_globals. During implementation, develop the application so that it does not rely on this feature, but be wary of implementing a register_globals emulation that is subject to weaknesses such as CWE-95, CWE-621, and similar issues.
- Observed examples (references only, no descriptions): CVE-2024-49038, CVE-2024-54142, CVE-2021-25926, CVE-2021-25963, CVE-2021-1879, CVE-2020-3580, CVE-2014-8958, CVE-2017-9764, CVE-2014-5198, CVE-2008-5080 and 10 more.

## CWE-89: Improper Neutralization of Special Elements used in an SQL Command

- Abstraction: Base. Status: Stable. Cited by the reviewed Odyssey knowledge.
- Description: The product constructs all or part of an SQL command using externally-influenced input from an upstream component, but it does not neutralize or incorrectly neutralizes special elements that could modify the intended SQL command when it is sent to a downstream component. Without sufficient removal or quoting of SQL syntax in user-controllable inputs, the generated SQL query can cause those inputs to be interpreted as SQL instead of ordinary user data.
- Alternate terms: SQL Injection; SQLi.
- Related weaknesses: ChildOf CWE-943 (Improper Neutralization of Special Elements in Data Query Logic) [view 1000, primary]; ChildOf CWE-74 (Improper Neutralization of Special Elements in Output Used by a Downstream Component) [view 1003, primary].
- Ordinality: Primary, Resultant.
- Introduced in: Implementation — REALIZATION: This weakness is caused during implementation of an architectural security tactic.
- Introduced in: Implementation — This weakness typically appears in data-rich applications that save user inputs in a database.
- Consequence: scope Confidentiality, Integrity, Availability; impact Execute Unauthorized Code or Commands.
- Consequence: scope Confidentiality; impact Read Application Data.
- Consequence: scope Authentication; impact Gain Privileges or Assume Identity, Bypass Protection Mechanism.
- Consequence: scope Access Control; impact Bypass Protection Mechanism.
- Consequence: scope Integrity; impact Modify Application Data.
- Detection: Automated Static Analysis — This weakness can often be detected using automated static analysis tools. Many modern tools use data flow analysis or constraint-based techniques to minimize the number of false positives. Automated static analysis might not be able to recognize when proper input validation is being performed, leading to false positives - i.e., warnings that do not have any security consequences or do not require any code changes. [shortened at import; the full text is in the CWE entry]
- Detection: Automated Dynamic Analysis (effectiveness: Moderate) — This weakness can be detected using dynamic tools and techniques that interact with the software using large test suites with many diverse inputs, such as fuzz testing (fuzzing), robustness testing, and fault injection. The software's operation may slow down, but it should not become unstable, crash, or generate incorrect results.
- Detection: Manual Analysis — Manual analysis can be useful for finding this weakness, but it might not achieve desired code coverage within limited time constraints. This becomes difficult for weaknesses that must be considered for all inputs, since the attack surface can be too large.
- Detection: Automated Static Analysis - Binary or Bytecode (effectiveness: High) — Highly cost effective: Bytecode Weakness Analysis - including disassembler + source code weakness analysis Binary Weakness Analysis - including disassembler + source code weakness analysis
- Detection: Dynamic Analysis with Automated Results Interpretation (effectiveness: High) — Highly cost effective: Database Scanners Cost effective for partial coverage: Web Application Scanner Web Services Scanner
- Detection: Dynamic Analysis with Manual Results Interpretation (effectiveness: SOAR Partial) — Cost effective for partial coverage: Fuzz Tester Framework-based Fuzzer
- Detection: Manual Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Manual Source Code Review (not inspections) Cost effective for partial coverage: Focused Manual Spotcheck - Focused manual analysis of source
- Detection: Automated Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Source code Weakness Analyzer Context-configured Source Code Weakness Analyzer
- Detection: Architecture or Design Review (effectiveness: High) — Highly cost effective: Formal Methods / Correct-By-Construction Cost effective for partial coverage: Inspection (IEEE 1028 standard) (can apply to requirements, design, source code, etc.)
- Mitigation (Architecture and Design › Libraries or Frameworks): Use a vetted library or framework that does not allow this weakness to occur or provides constructs that make this weakness easier to avoid [REF-1482]. For example, consider using persistence layers such as Hibernate or Enterprise Java Beans, which can provide significant protection against SQL injection if used properly.
- Mitigation (Architecture and Design › Parameterization): If available, use structured mechanisms that automatically enforce the separation between data and code. These mechanisms may be able to provide the relevant quoting, encoding, and validation automatically, instead of relying on the developer to provide this capability at every point where output is generated. Process SQL queries using prepared statements, parameterized queries, or stored procedures. These features should accept parameters or variables and support strong typing. Do not dynamically construct and execute query strings within these features using exec or similar functionality, since this may re-introduce the possibility of SQL injection. [REF-867]
- Mitigation (Architecture and Design Operation › Environment Hardening): Run your code using the lowest privileges that are required to accomplish the necessary tasks [REF-76]. If possible, create isolated accounts with limited privileges that are only used for a single task. That way, a successful attack will not immediately give the attacker access to the rest of the software or its environment. For example, database applications rarely need to run as the database administrator, especially in day-to-day operations. Specifically, follow the principle of least privilege when creating user accounts to a SQL database. The database users should only have the minimum privileges necessary to use their account. [shortened at import; the full text is in the CWE entry]
- Mitigation (Architecture and Design): For any security checks that are performed on the client side, ensure that these checks are duplicated on the server side, in order to avoid CWE-602. Attackers can bypass the client-side checks by modifying values after the checks have been performed, or by changing the client to remove the client-side checks entirely. Then, these modified values would be submitted to the server.
- Mitigation (Implementation › Output Encoding): While it is risky to use dynamically-generated query strings, code, or commands that mix control and data together, sometimes it may be unavoidable. Properly quote arguments and escape any special characters within those arguments. The most conservative approach is to escape or filter all characters that do not pass an extremely strict allowlist (such as everything that is not alphanumeric or white space). If some special characters are still needed, such as white space, wrap each argument in quotes after the escaping/filtering step. Be careful of argument injection (CWE-88). Instead of building a new implementation, such features may be available in the database or programming language. [shortened at import; the full text is in the CWE entry]
- Mitigation (Implementation › Input Validation): Assume all input is malicious. Use an accept known good input validation strategy, i.e., use a list of acceptable inputs that strictly conform to specifications. Reject any input that does not strictly conform to specifications, or transform it into something that does. When performing input validation, consider all potentially relevant properties, including length, type of input, the full range of acceptable values, missing or extra inputs, syntax, consistency across related fields, and conformance to business rules. [shortened at import; the full text is in the CWE entry]
- Mitigation (Architecture and Design › Enforcement by Conversion): When the set of acceptable objects, such as filenames or URLs, is limited or known, create a mapping from a set of fixed input values (such as numeric IDs) to the actual filenames or URLs, and reject all other inputs.
- Mitigation (Implementation): Ensure that error messages only contain minimal details that are useful to the intended audience and no one else. The messages need to strike the balance between being too cryptic (which can confuse users) or being too detailed (which may reveal more than intended). The messages should not reveal the methods that were used to determine the error. Attackers can use detailed information to refine or optimize their original attack, thereby increasing their chances of success. If errors must be captured in some detail, record them in log messages, but consider what could occur if the log messages can be viewed by attackers. [shortened at import; the full text is in the CWE entry]
- Mitigation (Operation › Firewall › Moderate): Use an application firewall that can detect attacks against this weakness. It can be beneficial in cases in which the code cannot be fixed (because it is controlled by a third party), as an emergency prevention measure while more comprehensive software assurance measures are applied, or to provide defense in depth [REF-1481.
- Mitigation (Operation Implementation › Environment Hardening): When using PHP, configure the application so that it does not use register_globals. During implementation, develop the application so that it does not rely on this feature, but be wary of implementing a register_globals emulation that is subject to weaknesses such as CWE-95, CWE-621, and similar issues.
- Observed examples (references only, no descriptions): CVE-2024-6847, CVE-2025-26794, CVE-2023-32530, CVE-2021-42258, CVE-2021-27101, CVE-2020-12271, CVE-2019-3792, CVE-2004-0366, CVE-2008-2790, CVE-2008-2223 and 5 more.

## CWE-94: Improper Control of Generation of Code

- Abstraction: Base. Status: Draft. Cited by the reviewed Odyssey knowledge.
- Description: The product constructs all or part of a code segment using externally-influenced input from an upstream component, but it does not neutralize or incorrectly neutralizes special elements that could modify the syntax or behavior of the intended code segment.
- Alternate terms: Code Injection.
- Related weaknesses: ChildOf CWE-74 (Improper Neutralization of Special Elements in Output Used by a Downstream Component) [view 1000, primary]; ChildOf CWE-74 (Improper Neutralization of Special Elements in Output Used by a Downstream Component) [view 1003, primary]; ChildOf CWE-913 (Improper Control of Dynamically-Managed Code Resources) [view 1000].
- Ordinality: Primary, Resultant.
- Introduced in: Implementation — REALIZATION: This weakness is caused during implementation of an architectural security tactic.
- Consequence: scope Access Control; impact Bypass Protection Mechanism.
- Consequence: scope Access Control; impact Gain Privileges or Assume Identity.
- Consequence: scope Integrity, Confidentiality, Availability; impact Execute Unauthorized Code or Commands.
- Consequence: scope Non-Repudiation; impact Hide Activities.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Architecture and Design › Refactoring): Refactor your program so that you do not have to dynamically generate code.
- Mitigation (Architecture and Design): Run your code in a jail or similar sandbox environment that enforces strict boundaries between the process and the operating system. This may effectively restrict which code can be executed by your product. Examples include the Unix chroot jail and AppArmor. In general, managed code may provide some protection. This may not be a feasible solution, and it only limits the impact to the operating system; the rest of your application may still be subject to compromise. Be careful to avoid CWE-243 and other weaknesses related to jails.
- Mitigation (Implementation › Input Validation): Assume all input is malicious. Use an accept known good input validation strategy, i.e., use a list of acceptable inputs that strictly conform to specifications. Reject any input that does not strictly conform to specifications, or transform it into something that does. When performing input validation, consider all potentially relevant properties, including length, type of input, the full range of acceptable values, missing or extra inputs, syntax, consistency across related fields, and conformance to business rules. [shortened at import; the full text is in the CWE entry]
- Mitigation (Testing): Use dynamic tools and techniques that interact with the product using large test suites with many diverse inputs, such as fuzz testing (fuzzing), robustness testing, and fault injection. The product's operation may slow down, but it should not become unstable, crash, or generate incorrect results.
- Mitigation (Operation › Compilation or Build Hardening): Run the code in an environment that performs automatic taint propagation and prevents any command execution that uses tainted variables, such as Perl's -T switch. This will force the program to perform validation steps that remove the taint, although you must be careful to correctly validate your inputs so that you do not accidentally mark dangerous inputs as untainted (see CWE-183 and CWE-184).
- Mitigation (Operation › Environment Hardening): Run the code in an environment that performs automatic taint propagation and prevents any command execution that uses tainted variables, such as Perl's -T switch. This will force the program to perform validation steps that remove the taint, although you must be careful to correctly validate your inputs so that you do not accidentally mark dangerous inputs as untainted (see CWE-183 and CWE-184).
- Mitigation (Implementation › Discouraged Common Practice): For Python programs, it is frequently encouraged to use the ast.literal_eval() function instead of eval, since it is intentionally designed to avoid executing code. However, an adversary could still cause excessive memory or stack consumption via deeply nested structures [REF-1372], so the python documentation discourages use of ast.literal_eval() on untrusted data [REF-1373].
- Observed examples (references only, no descriptions): CVE-2023-29374, CVE-2024-5565, CVE-2024-4181, CVE-2022-2054, CVE-2021-22204, CVE-2020-8218, CVE-2008-5071, CVE-2002-1750, CVE-2008-5305, CVE-2002-1752 and 12 more.

## CWE-200: Exposure of Sensitive Information to an Unauthorized Actor

- Abstraction: Class. Status: Draft. Included as the parent of a cited weakness.
- Description: The product exposes sensitive information to an actor that is not explicitly authorized to have access to that information.
- Alternate terms: Information Disclosure; Information Leak.
- Related weaknesses: ChildOf CWE-668 (Exposure of Resource to Wrong Sphere) [view 1000, primary].
- Ordinality: Primary:DESCRIPTION:Developers may insert sensitive information that they do not believe, or they might forget to remove the sensitive information after it has been processed, Resultant:DESCRIPTION:Separate mistakes or weaknesses could inadvertently make the sensitive information available to an attacker, such as in a detailed error message that can be read by an unauthorized party.
- Introduced in: Architecture and Design
- Introduced in: Implementation
- Consequence: scope Confidentiality; impact Read Application Data.
- Detection: Automated Static Analysis - Binary or Bytecode (effectiveness: SOAR Partial) — Cost effective for partial coverage: Bytecode Weakness Analysis - including disassembler + source code weakness analysis Inter-application Flow Analysis
- Detection: Dynamic Analysis with Automated Results Interpretation (effectiveness: High) — Highly cost effective: Web Application Scanner Web Services Scanner Database Scanners
- Detection: Dynamic Analysis with Manual Results Interpretation (effectiveness: SOAR Partial) — Cost effective for partial coverage: Fuzz Tester Framework-based Fuzzer Automated Monitored Execution Monitored Virtual Environment - run potentially malicious code in sandbox / wrapper / virtual machine, see if it does anything suspicious
- Detection: Manual Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Manual Source Code Review (not inspections)
- Detection: Automated Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Context-configured Source Code Weakness Analyzer Cost effective for partial coverage: Source code Weakness Analyzer
- Detection: Architecture or Design Review (effectiveness: High) — Highly cost effective: Formal Methods / Correct-By-Construction Cost effective for partial coverage: Attack Modeling Inspection (IEEE 1028 standard) (can apply to requirements, design, source code, etc.)
- Mitigation (Architecture and Design › Separation of Privilege): Compartmentalize the system to have safe areas where trust boundaries can be unambiguously drawn. Do not allow sensitive data to go outside of the trust boundary and always be careful when interfacing with a compartment outside of the safe area. Ensure that appropriate compartmentalization is built into the system design, and the compartmentalization allows for and reinforces privilege separation functionality. Architects and designers should rely on the principle of least privilege to decide the appropriate time to use privileges and the time to drop privileges.
- Observed examples (references only, no descriptions): CVE-2022-31162, CVE-2021-25476, CVE-2001-1483, CVE-2001-1528, CVE-2004-2150, CVE-2005-1205, CVE-2002-1725, CVE-2002-0515, CVE-2004-0778, CVE-2000-1117 and 9 more.

## CWE-284: Improper Access Control

- Abstraction: Pillar. Status: Incomplete. Included as the parent of a cited weakness.
- Description: The product does not restrict or incorrectly restricts access to a resource from an unauthorized actor.
- Alternate terms: Authorization.
- Ordinality: Primary.
- Introduced in: Architecture and Design
- Introduced in: Implementation — REALIZATION: This weakness is caused during implementation of an architectural security tactic.
- Introduced in: Operation
- Consequence: scope Other; impact Varies by Context, Gain Privileges or Assume Identity.
- Mitigation (Architecture and Design Operation): Very carefully manage the setting, management, and handling of privileges. Explicitly manage trust zones in the software.
- Mitigation (Architecture and Design › Separation of Privilege): Compartmentalize the system to have safe areas where trust boundaries can be unambiguously drawn. Do not allow sensitive data to go outside of the trust boundary and always be careful when interfacing with a compartment outside of the safe area. Ensure that appropriate compartmentalization is built into the system design, and the compartmentalization allows for and reinforces privilege separation functionality. Architects and designers should rely on the principle of least privilege to decide the appropriate time to use privileges and the time to drop privileges.
- Observed examples (references only, no descriptions): CVE-2023-26463, CVE-2022-24985, CVE-2022-29238, CVE-2022-23607, CVE-2021-21972, CVE-2021-37415, CVE-2021-35033, CVE-2020-10263, CVE-2020-13927, CVE-2010-4624.

## CWE-285: Improper Authorization

- Abstraction: Class. Status: Draft. Included as the parent of a cited weakness.
- Description: The product does not perform or incorrectly performs an authorization check when an actor attempts to access a resource or perform an action.
- Alternate terms: AuthZ.
- Background: An access control list (ACL) represents who/what has permissions to a given object. Different operating systems implement (ACLs) in different ways. In UNIX, there are three types of permissions: read, write, and execute. Users are divided into three classes for file access: owner, group owner, and all other users where each class has a separate set of rights. In Windows NT, there are four basic types of permissions for files: No access, Read access, Change access, and Full control. Windows NT extends the concept of three types of users in UNIX to include a list of users and groups along with their associated permissions. A user can create an object (file) and assign specified permissions to that object.
- Related weaknesses: ChildOf CWE-284 (Improper Access Control) [view 1000, primary]; ChildOf CWE-284 (Improper Access Control) [view 1340, primary].
- Ordinality: Primary, Resultant.
- Introduced in: Implementation — REALIZATION: This weakness is caused during implementation of an architectural security tactic. A developer may introduce authorization weaknesses because of a lack of understanding about the underlying technologies. For example, a developer may assume that attackers cannot modify certain inputs such as headers or cookies.
- Introduced in: Architecture and Design — Authorization weaknesses may arise when a single-user application is ported to a multi-user environment.
- Introduced in: Operation
- Consequence: scope Confidentiality; impact Read Application Data, Read Files or Directories.
- Consequence: scope Integrity; impact Modify Application Data, Modify Files or Directories.
- Consequence: scope Access Control; impact Gain Privileges or Assume Identity, Execute Unauthorized Code or Commands.
- Detection: Automated Static Analysis (effectiveness: Limited) — Automated static analysis is useful for detecting commonly-used idioms for authorization. A tool may be able to analyze related configuration files, such as .htaccess in Apache web servers, or detect the usage of commonly-used authorization libraries. Generally, automated static analysis tools have difficulty detecting custom authorization schemes. In addition, the software's design may include some functionality that is accessible to any user and does not require an authorization check; an automated technique that detects the absence of authorization may report false positives.
- Detection: Automated Dynamic Analysis — Automated dynamic analysis may find many or all possible interfaces that do not require authorization, but manual analysis is required to determine if the lack of authorization violates business logic
- Detection: Manual Analysis (effectiveness: Moderate) — This weakness can be detected using tools and techniques that require manual (human) analysis, such as penetration testing, threat modeling, and interactive tools that allow the tester to record and modify an active session. Specifically, manual static analysis is useful for evaluating the correctness of custom authorization mechanisms.
- Detection: Manual Static Analysis - Binary or Bytecode (effectiveness: SOAR Partial) — Cost effective for partial coverage: Binary / Bytecode disassembler - then use manual analysis for vulnerabilities & anomalies
- Detection: Dynamic Analysis with Automated Results Interpretation (effectiveness: SOAR Partial) — Cost effective for partial coverage: Web Application Scanner Web Services Scanner Database Scanners
- Detection: Dynamic Analysis with Manual Results Interpretation (effectiveness: SOAR Partial) — Cost effective for partial coverage: Host Application Interface Scanner Fuzz Tester Framework-based Fuzzer Forced Path Execution Monitored Virtual Environment - run potentially malicious code in sandbox / wrapper / virtual machine, see if it does anything suspicious
- Detection: Manual Static Analysis - Source Code (effectiveness: SOAR Partial) — Cost effective for partial coverage: Focused Manual Spotcheck - Focused manual analysis of source Manual Source Code Review (not inspections)
- Detection: Automated Static Analysis - Source Code (effectiveness: SOAR Partial) — Cost effective for partial coverage: Context-configured Source Code Weakness Analyzer
- Detection: Architecture or Design Review (effectiveness: High) — Highly cost effective: Formal Methods / Correct-By-Construction Cost effective for partial coverage: Inspection (IEEE 1028 standard) (can apply to requirements, design, source code, etc.)
- Mitigation (Architecture and Design): Divide the product into anonymous, normal, privileged, and administrative areas. Reduce the attack surface by carefully mapping roles with data and functionality. Use role-based access control (RBAC) to enforce the roles at the appropriate boundaries. Note that this approach may not protect against horizontal authorization, i.e., it will not protect a user from attacking others with the same role.
- Mitigation (Architecture and Design): Ensure that you perform access control checks related to your business logic. These checks may be different than the access control checks that you apply to more generic resources such as files, connections, processes, memory, and database records. For example, a database may restrict access for medical records to a specific database user, but each record might only be intended to be accessible to the patient and the patient's doctor.
- Mitigation (Architecture and Design › Libraries or Frameworks): Use a vetted library or framework that does not allow this weakness to occur or provides constructs that make this weakness easier to avoid. For example, consider using authorization frameworks such as the JAAS Authorization Framework [REF-233] and the OWASP ESAPI Access Control feature [REF-45].
- Mitigation (Architecture and Design): For web applications, make sure that the access control mechanism is enforced correctly at the server side on every page. Users should not be able to access any unauthorized functionality or information by simply requesting direct access to that page. One way to do this is to ensure that all pages containing sensitive information are not cached, and that all such pages restrict access to requests that are accompanied by an active and authenticated session token associated with a user who has the required permissions to access that page.
- Mitigation (System Configuration Installation): Use the access control capabilities of your operating system and server environment and define your access control lists accordingly. Use a default deny policy when defining these ACLs.
- Observed examples (references only, no descriptions): CVE-2024-6845, CVE-2022-24730, CVE-2009-3168, CVE-2009-2960, CVE-2009-3597, CVE-2009-2282, CVE-2009-3230, CVE-2009-2213, CVE-2009-0034, CVE-2008-6123 and 11 more.

## CWE-287: Improper Authentication

- Abstraction: Class. Status: Draft. Cited by the reviewed Odyssey knowledge.
- Description: When an actor claims to have a given identity, the product does not prove or insufficiently proves that the claim is correct.
- Alternate terms: authentification; AuthN; AuthC.
- Related weaknesses: ChildOf CWE-284 (Improper Access Control) [view 1000, primary]; ChildOf CWE-284 (Improper Access Control) [view 1340, primary].
- Ordinality: Primary, Resultant.
- Introduced in: Architecture and Design
- Introduced in: Implementation — REALIZATION: This weakness is caused during implementation of an architectural security tactic.
- Consequence: scope Integrity, Confidentiality, Availability, Access Control; impact Read Application Data, Gain Privileges or Assume Identity, Execute Unauthorized Code or Commands.
- Detection: Automated Static Analysis (effectiveness: Limited) — Automated static analysis is useful for detecting certain types of authentication. A tool may be able to analyze related configuration files, such as .htaccess in Apache web servers, or detect the usage of commonly-used authentication libraries. Generally, automated static analysis tools have difficulty detecting custom authentication schemes. In addition, the software's design may include some functionality that is accessible to any user and does not require an established identity; an automated technique that detects the absence of authentication may report false positives.
- Detection: Manual Static Analysis (effectiveness: High) — This weakness can be detected using tools and techniques that require manual (human) analysis, such as penetration testing, threat modeling, and interactive tools that allow the tester to record and modify an active session. Manual static analysis is useful for evaluating the correctness of custom authentication mechanisms.
- Detection: Manual Static Analysis - Binary or Bytecode (effectiveness: SOAR Partial) — Cost effective for partial coverage: Binary / Bytecode disassembler - then use manual analysis for vulnerabilities & anomalies
- Detection: Dynamic Analysis with Automated Results Interpretation (effectiveness: SOAR Partial) — Cost effective for partial coverage: Web Application Scanner Web Services Scanner Database Scanners
- Detection: Dynamic Analysis with Manual Results Interpretation (effectiveness: SOAR Partial) — Cost effective for partial coverage: Fuzz Tester Framework-based Fuzzer
- Detection: Manual Static Analysis - Source Code (effectiveness: SOAR Partial) — Cost effective for partial coverage: Manual Source Code Review (not inspections)
- Detection: Automated Static Analysis - Source Code (effectiveness: SOAR Partial) — Cost effective for partial coverage: Source code Weakness Analyzer Context-configured Source Code Weakness Analyzer
- Detection: Automated Static Analysis (effectiveness: SOAR Partial) — Cost effective for partial coverage: Configuration Checker
- Detection: Architecture or Design Review (effectiveness: High) — Highly cost effective: Inspection (IEEE 1028 standard) (can apply to requirements, design, source code, etc.) Formal Methods / Correct-By-Construction
- Mitigation (Architecture and Design › Libraries or Frameworks): Use an authentication framework or library such as the OWASP ESAPI Authentication feature.
- Observed examples (references only, no descriptions): CVE-2024-11680, CVE-2022-35248, CVE-2022-36436, CVE-2022-30034, CVE-2022-29951, CVE-2022-29952, CVE-2022-30313, CVE-2022-30317, CVE-2022-33139, CVE-2021-3116 and 23 more.

## CWE-327: Use of a Broken or Risky Cryptographic Algorithm

- Abstraction: Class. Status: Draft. Cited by the reviewed Odyssey knowledge.
- Description: The product uses a broken or risky cryptographic algorithm or protocol.
- Extended description: Cryptographic algorithms are the methods by which data is scrambled to prevent observation or influence by unauthorized actors. Insecure cryptography can be exploited to expose sensitive information, modify data in unexpected ways, spoof identities of other users or devices, or other impacts. It is very difficult to produce a secure algorithm, and even high-profile algorithms by accomplished cryptographic experts have been broken. Well-known techniques exist to break or weaken various kinds of cryptography. Accordingly, there are a small number of well-understood and heavily studied algorithms that should be used by most products. Using a non-standard or known-insecure algorithm is dangerous because a determined adversary may be able to break the algorithm and compromise whatever data has been protected. Since the state of cryptography advances so rapidly, it is common for an algorithm to be considered unsafe even if it was once thought to be strong. This can happen when new attacks are discovered, or if computing power increases so much that the cryptographic algorithm no longer provides the amount of protection that was originally thought. For a number of reasons, this weakness is even more challenging to manage with hardware deployment of cryptographic algorithms as opposed to software implementation. First, if a flaw is discovered with hardware-implemented cryptography, the flaw cannot be fixed in most cases without a recall of the product, because hardware is not easily replaceable like software. Second, because the hardware product is expected to work for years, the adversary's computing power will only increase over time.
- Related weaknesses: ChildOf CWE-693 (Protection Mechanism Failure) [view 1000, primary]; PeerOf CWE-311 (Missing Encryption of Sensitive Data) [view 1000].
- Ordinality: Primary.
- Introduced in: Architecture and Design — COMMISSION: This weakness refers to an incorrect design related to an architectural security tactic.
- Introduced in: Implementation — With hardware, the Architecture or Design Phase might start with compliant cryptography, but it is replaced with a non-compliant crypto during the later Implementation phase due to implementation constraints (e.g., not enough entropy to make it function properly, or not enough silicon real estate available to implement). Or, in rare cases (especially for long projects that span over years), the Architecture specifications might start with cryptography that was originally compliant at the time the Architectural specs were written, but over the time it became non-compliant due to progress made in attacking the crypto.
- Consequence: scope Confidentiality; impact Read Application Data.
- Consequence: scope Integrity; impact Modify Application Data.
- Consequence: scope Accountability, Non-Repudiation; impact Hide Activities.
- Detection: Automated Analysis (effectiveness: Moderate) — Automated methods may be useful for recognizing commonly-used libraries or features that have become obsolete.
- Detection: Manual Analysis — This weakness can be detected using tools and techniques that require manual (human) analysis, such as penetration testing, threat modeling, and interactive tools that allow the tester to record and modify an active session.
- Detection: Automated Static Analysis - Binary or Bytecode (effectiveness: SOAR Partial) — Cost effective for partial coverage: Bytecode Weakness Analysis - including disassembler + source code weakness analysis Binary Weakness Analysis - including disassembler + source code weakness analysis Binary / Bytecode simple extractor - strings, ELF readers, etc.
- Detection: Manual Static Analysis - Binary or Bytecode (effectiveness: SOAR Partial) — Cost effective for partial coverage: Binary / Bytecode disassembler - then use manual analysis for vulnerabilities & anomalies
- Detection: Dynamic Analysis with Automated Results Interpretation (effectiveness: SOAR Partial) — Cost effective for partial coverage: Web Application Scanner Web Services Scanner Database Scanners
- Detection: Dynamic Analysis with Manual Results Interpretation (effectiveness: High) — Highly cost effective: Man-in-the-middle attack tool Cost effective for partial coverage: Framework-based Fuzzer Automated Monitored Execution Monitored Virtual Environment - run potentially malicious code in sandbox / wrapper / virtual machine, see if it does anything suspicious
- Detection: Manual Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Manual Source Code Review (not inspections) Cost effective for partial coverage: Focused Manual Spotcheck - Focused manual analysis of source
- Detection: Automated Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Source code Weakness Analyzer Context-configured Source Code Weakness Analyzer
- Detection: Automated Static Analysis (effectiveness: SOAR Partial) — Cost effective for partial coverage: Configuration Checker
- Detection: Architecture or Design Review (effectiveness: High) — Highly cost effective: Formal Methods / Correct-By-Construction Cost effective for partial coverage: Inspection (IEEE 1028 standard) (can apply to requirements, design, source code, etc.)
- Mitigation (Architecture and Design › Libraries or Frameworks): When there is a need to store or transmit sensitive data, use strong, up-to-date cryptographic algorithms to encrypt that data. Select a well-vetted algorithm that is currently considered to be strong by experts in the field, and use well-tested implementations. As with all cryptographic mechanisms, the source code should be available for analysis. For example, US government systems require FIPS 140-2 certification [REF-1192]. Do not develop custom or private cryptographic algorithms. They will likely be exposed to attacks that are well-understood by cryptographers. Reverse engineering techniques are mature. [shortened at import; the full text is in the CWE entry]
- Mitigation (Architecture and Design › Defense in Depth): Ensure that the design allows one cryptographic algorithm to be replaced with another in the next generation or version. Where possible, use wrappers to make the interfaces uniform. This will make it easier to upgrade to stronger algorithms. With hardware, design the product at the Intellectual Property (IP) level so that one cryptographic algorithm can be replaced with another in the next generation of the hardware product.
- Mitigation (Architecture and Design): Carefully manage and protect cryptographic keys (see CWE-320). If the keys can be guessed or stolen, then the strength of the cryptography itself is irrelevant.
- Mitigation (Architecture and Design › Libraries or Frameworks): Use a vetted library or framework that does not allow this weakness to occur or provides constructs that make this weakness easier to avoid [REF-1482]. Industry-standard implementations will save development time and may be more likely to avoid errors that can occur during implementation of cryptographic algorithms. Consider the ESAPI Encryption feature.
- Mitigation (Implementation Architecture and Design): When using industry-approved techniques, use them correctly. Don't cut corners by skipping resource-intensive steps (CWE-325). These steps are often essential for preventing common attacks.
- Observed examples (references only, no descriptions): CVE-2022-30273, CVE-2022-30320, CVE-2008-3775, CVE-2007-4150, CVE-2007-5460, CVE-2005-4860, CVE-2002-2058, CVE-2008-3188, CVE-2005-2946, CVE-2007-6013.

## CWE-329: Generation of Predictable IV with CBC Mode

- Abstraction: Variant. Status: Draft. Cited by the reviewed Odyssey knowledge.
- Description: The product generates and uses a predictable initialization Vector (IV) with Cipher Block Chaining (CBC) Mode, which causes algorithms to be susceptible to dictionary attacks when they are encrypted under the same key.
- Extended description: CBC mode eliminates a weakness of Electronic Code Book (ECB) mode by allowing identical plaintext blocks to be encrypted to different ciphertext blocks. This is possible by the XOR-ing of an IV with the initial plaintext block so that every plaintext block in the chain is XOR'd with a different value before encryption. If IVs are reused, then identical plaintexts would be encrypted to identical ciphertexts. However, even if IVs are not identical but are predictable, then they still break the security of CBC mode against Chosen Plaintext Attacks (CPA).
- Background: CBC mode is a commonly used mode of operation for a block cipher. It works by XOR-ing an IV with the initial block of a plaintext prior to encryption and then XOR-ing each successive block of plaintext with the previous block of ciphertext before encryption. C_0 = IV C_i = E_k{M_i XOR C_{i-1}} When used properly, CBC mode provides security against chosen plaintext attacks. Having an unpredictable IV is a crucial underpinning of this. See [REF-1171].
- Related weaknesses: ChildOf CWE-1204 (Generation of Weak Initialization Vector (IV)) [view 1000, primary]; ChildOf CWE-573 (Improper Following of Specification by Caller) [view 1000].
- Ordinality: Primary, Resultant.
- Introduced in: Implementation — Developers might dismiss the importance of an unpredictable IV and choose an easier implementation to save effort, weakening the scheme in the process.
- Consequence: scope Confidentiality; impact Read Application Data.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Implementation): NIST recommends two methods of generating unpredictable IVs for CBC mode [REF-1172]. The first is to generate the IV randomly. The second method is to encrypt a nonce with the same key and cipher to be used to encrypt the plaintext. In this case the nonce must be unique but can be predictable, since the block cipher will act as a pseudo random permutation.
- Observed examples (references only, no descriptions): CVE-2020-5408, CVE-2017-17704, CVE-2017-11133, CVE-2007-3528, CVE-2011-3389.

## CWE-330: Use of Insufficiently Random Values

- Abstraction: Class. Status: Stable. Cited by the reviewed Odyssey knowledge.
- Description: The product uses insufficiently random numbers or values in a security context that depends on unpredictable numbers.
- Background: Computers are deterministic machines, and as such are unable to produce true randomness. Pseudo-Random Number Generators (PRNGs) approximate randomness algorithmically, starting with a seed from which subsequent values are calculated. There are two types of PRNGs: statistical and cryptographic. Statistical PRNGs provide useful statistical properties, but their output is highly predictable and forms an easy to reproduce numeric stream that is unsuitable for use in cases where security depends on generated values being unpredictable. Cryptographic PRNGs address this problem by generating output that is more difficult to predict. For a value to be cryptographically secure, it must be impossible or highly improbable for an attacker to distinguish between it and a truly random value.
- Related weaknesses: ChildOf CWE-693 (Protection Mechanism Failure) [view 1000, primary]; CanPrecede CWE-804 (Guessable CAPTCHA) [view 1000].
- Ordinality: Primary.
- Introduced in: Architecture and Design
- Introduced in: Implementation — REALIZATION: This weakness is caused during implementation of an architectural security tactic.
- Consequence: scope Confidentiality, Other; impact Other.
- Consequence: scope Access Control, Other; impact Bypass Protection Mechanism, Other.
- Consequence: scope Access Control; impact Bypass Protection Mechanism, Gain Privileges or Assume Identity.
- Detection: Black Box — Use monitoring tools that examine the software's process as it interacts with the operating system and the network. This technique is useful in cases when source code is unavailable, if the software was not developed by you, or if you want to verify that the build phase did not introduce any new weaknesses. [shortened at import; the full text is in the CWE entry]
- Detection: Automated Static Analysis - Binary or Bytecode (effectiveness: SOAR Partial) — Cost effective for partial coverage: Bytecode Weakness Analysis - including disassembler + source code weakness analysis Binary Weakness Analysis - including disassembler + source code weakness analysis
- Detection: Manual Static Analysis - Binary or Bytecode (effectiveness: SOAR Partial) — Cost effective for partial coverage: Binary / Bytecode disassembler - then use manual analysis for vulnerabilities & anomalies
- Detection: Dynamic Analysis with Manual Results Interpretation (effectiveness: SOAR Partial) — Cost effective for partial coverage: Man-in-the-middle attack tool
- Detection: Manual Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Focused Manual Spotcheck - Focused manual analysis of source Manual Source Code Review (not inspections)
- Detection: Automated Static Analysis - Source Code (effectiveness: SOAR Partial) — Cost effective for partial coverage: Source code Weakness Analyzer Context-configured Source Code Weakness Analyzer
- Detection: Architecture or Design Review (effectiveness: High) — Highly cost effective: Inspection (IEEE 1028 standard) (can apply to requirements, design, source code, etc.)
- Mitigation (Architecture and Design): Use a well-vetted algorithm that is currently considered to be strong by experts in the field, and select well-tested implementations with adequate length seeds. In general, if a pseudo-random number generator is not advertised as being cryptographically secure, then it is probably a statistical PRNG and should not be used in security-sensitive contexts. Pseudo-random number generators can produce predictable numbers if the generator is known and the seed can be guessed. A 256-bit seed is a good starting point for producing a random enough number.
- Mitigation (Implementation): Consider a PRNG that re-seeds itself as needed from high quality pseudo-random output sources, such as hardware devices.
- Mitigation (Architecture and Design Requirements › Libraries or Frameworks): Use products or modules that conform to FIPS 140-2 [REF-267] to avoid obvious entropy problems. Consult FIPS 140-2 Annex C (Approved Random Number Generators).
- Observed examples (references only, no descriptions): CVE-2021-3692, CVE-2020-7010, CVE-2009-3278, CVE-2009-3238, CVE-2009-2367, CVE-2009-2158, CVE-2009-0255, CVE-2008-5162, CVE-2008-4905, CVE-2008-4929 and 7 more.

## CWE-344: Use of Invariant Value in Dynamically Changing Context

- Abstraction: Base. Status: Draft. Included as the parent of a cited weakness.
- Description: The product uses a constant value, name, or reference, but this value can (or should) vary across different environments.
- Related weaknesses: ChildOf CWE-330 (Use of Insufficiently Random Values) [view 1000, primary].
- Ordinality: Primary, Resultant.
- Introduced in: Architecture and Design
- Introduced in: Implementation
- Consequence: scope Other; impact Varies by Context.
- Observed examples (references only, no descriptions): CVE-2002-0980.

## CWE-345: Insufficient Verification of Data Authenticity

- Abstraction: Class. Status: Draft. Included as the parent of a cited weakness.
- Description: The product does not sufficiently verify the origin or authenticity of data, in a way that causes it to accept invalid data.
- Related weaknesses: ChildOf CWE-693 (Protection Mechanism Failure) [view 1000, primary].
- Ordinality: Primary, Resultant.
- Introduced in: Architecture and Design
- Introduced in: Implementation — REALIZATION: This weakness is caused during implementation of an architectural security tactic.
- Consequence: scope Integrity, Other; impact Varies by Context, Unexpected State.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Observed examples (references only, no descriptions): CVE-2022-30260, CVE-2022-30267, CVE-2022-30272.

## CWE-352: Cross-Site Request Forgery

- Abstraction: Compound. Status: Stable. Cited by the reviewed Odyssey knowledge.
- Description: The web application does not, or cannot, sufficiently verify whether a request was intentionally provided by the user who sent the request, which could have originated from an unauthorized actor.
- Alternate terms: Session Riding; Cross Site Reference Forgery; XSRF; CSRF.
- Related weaknesses: ChildOf CWE-345 (Insufficient Verification of Data Authenticity) [view 1000, primary]; ChildOf CWE-345 (Insufficient Verification of Data Authenticity) [view 1003, primary]; Requires CWE-346 (Origin Validation Error) [view 1000]; Requires CWE-441 (Unintended Proxy or Intermediary) [view 1000]; Requires CWE-642 (External Control of Critical State Data) [view 1000]; Requires CWE-613 [view 1000].
- Ordinality: Primary, Resultant.
- Introduced in: Architecture and Design — REALIZATION: This weakness is caused during implementation of an architectural security tactic.
- Consequence: scope Confidentiality, Integrity, Availability, Non-Repudiation, Access Control; impact Gain Privileges or Assume Identity, Bypass Protection Mechanism, Read Application Data, Modify Application Data, DoS: Crash, Exit, or Restart.
- Detection: Manual Analysis (effectiveness: High) — This weakness can be detected using tools and techniques that require manual (human) analysis, such as penetration testing, threat modeling, and interactive tools that allow the tester to record and modify an active session. Specifically, manual analysis can be useful for finding this weakness, and for minimizing false positives assuming an understanding of business logic. However, it might not achieve desired code coverage within limited time constraints. [shortened at import; the full text is in the CWE entry]
- Detection: Automated Static Analysis (effectiveness: Limited) — CSRF is currently difficult to detect reliably using automated techniques. This is because each application has its own implicit security policy that dictates which requests can be influenced by an outsider and automatically performed on behalf of a user, versus which requests require strong confidence that the user intends to make the request. For example, a keyword search of the public portion of a web site is typically expected to be encoded within a link that can be launched automatically when the user clicks on the link.
- Detection: Automated Static Analysis - Binary or Bytecode (effectiveness: SOAR Partial) — Cost effective for partial coverage: Bytecode Weakness Analysis - including disassembler + source code weakness analysis Binary Weakness Analysis - including disassembler + source code weakness analysis
- Detection: Manual Static Analysis - Binary or Bytecode (effectiveness: SOAR Partial) — Cost effective for partial coverage: Binary / Bytecode disassembler - then use manual analysis for vulnerabilities & anomalies
- Detection: Dynamic Analysis with Automated Results Interpretation (effectiveness: High) — Highly cost effective: Web Application Scanner
- Detection: Dynamic Analysis with Manual Results Interpretation (effectiveness: High) — Highly cost effective: Fuzz Tester Framework-based Fuzzer
- Detection: Manual Static Analysis - Source Code (effectiveness: SOAR Partial) — Cost effective for partial coverage: Focused Manual Spotcheck - Focused manual analysis of source Manual Source Code Review (not inspections)
- Detection: Automated Static Analysis - Source Code (effectiveness: SOAR Partial) — Cost effective for partial coverage: Source code Weakness Analyzer Context-configured Source Code Weakness Analyzer
- Detection: Architecture or Design Review (effectiveness: SOAR Partial) — Cost effective for partial coverage: Inspection (IEEE 1028 standard) (can apply to requirements, design, source code, etc.) Formal Methods / Correct-By-Construction
- Mitigation (Architecture and Design › Libraries or Frameworks): Use a vetted library or framework that does not allow this weakness to occur or provides constructs that make this weakness easier to avoid [REF-1482]. For example, use anti-CSRF packages such as the OWASP CSRFGuard. [REF-330] Another example is the ESAPI Session Management control, which includes a component for CSRF. [REF-45]
- Mitigation (Implementation): Ensure that the application is free of cross-site scripting issues (CWE-79), because most CSRF defenses can be bypassed using attacker-controlled script.
- Mitigation (Architecture and Design): Generate a unique nonce for each form, place the nonce into the form, and verify the nonce upon receipt of the form. Be sure that the nonce is not predictable (CWE-330). [REF-332]
- Mitigation (Architecture and Design): Identify especially dangerous operations. When the user performs a dangerous operation, send a separate confirmation request to ensure that the user intended to perform that operation.
- Mitigation (Architecture and Design): Use the double-submitted cookie method as described by Felten and Zeller: When a user visits a site, the site should generate a pseudorandom value and set it as a cookie on the user's machine. The site should require every form submission to include this value as a form value and also as a cookie value. When a POST request is sent to the site, the request should only be considered valid if the form value and the cookie value are the same. Because of the same-origin policy, an attacker cannot read or modify the value stored in the cookie. To successfully submit a form on behalf of the user, the attacker would have to correctly guess the pseudorandom value. [shortened at import; the full text is in the CWE entry]
- Mitigation (Architecture and Design): Do not use the GET method for any request that triggers a state change.
- Mitigation (Implementation): Check the HTTP Referer header to see if the request originated from an expected page. This could break legitimate functionality, because users or proxies may have disabled sending the Referer for privacy reasons.
- Observed examples (references only, no descriptions): CVE-2004-1703, CVE-2004-1995, CVE-2004-1967, CVE-2004-1842, CVE-2005-1947, CVE-2005-2059, CVE-2005-1674, CVE-2009-3520, CVE-2009-3022, CVE-2009-3759.

## CWE-362: Concurrent Execution using Shared Resource with Improper Synchronization

- Abstraction: Class. Status: Draft. Cited by the reviewed Odyssey knowledge.
- Description: The product contains a concurrent code sequence that requires temporary, exclusive access to a shared resource, but a timing window exists in which the shared resource can be modified by another code sequence operating concurrently.
- Alternate terms: Race Condition.
- Background: A race condition occurs within concurrent environments, and it is effectively a property of a code sequence. Depending on the context, a code sequence may be in the form of a function call, a small number of instructions, a series of program invocations, etc.
- Related weaknesses: ChildOf CWE-662 (Improper Synchronization) [view 1000, primary]; CanPrecede CWE-416 (Use After Free) [view 1000]; CanPrecede CWE-476 (NULL Pointer Dereference) [view 1000].
- Ordinality: Primary, Resultant.
- Introduced in: Architecture and Design
- Introduced in: Implementation — Programmers may assume that certain code sequences execute too quickly to be affected by an interfering code sequence; when they are not, this violates atomicity. For example, the single x++ statement may appear atomic at the code layer, but it is actually non-atomic at the instruction layer, since it involves a read (the original value of x), followed by a computation (x+1), followed by a write (save the result to x).
- Consequence: scope Availability; impact DoS: Resource Consumption (CPU), DoS: Resource Consumption (Memory), DoS: Resource Consumption (Other).
- Consequence: scope Availability; impact DoS: Crash, Exit, or Restart, DoS: Instability.
- Consequence: scope Confidentiality, Integrity; impact Read Files or Directories, Read Application Data.
- Consequence: scope Access Control; impact Execute Unauthorized Code or Commands, Gain Privileges or Assume Identity, Bypass Protection Mechanism.
- Detection: Black Box — Black box methods may be able to identify evidence of race conditions via methods such as multiple simultaneous connections, which may cause the software to become instable or crash. However, race conditions with very narrow timing windows would not be detectable.
- Detection: White Box — Common idioms are detectable in white box analysis, such as time-of-check-time-of-use (TOCTOU) file operations (CWE-367), or double-checked locking (CWE-609).
- Detection: Automated Dynamic Analysis (effectiveness: Moderate) — This weakness can be detected using dynamic tools and techniques that interact with the software using large test suites with many diverse inputs, such as fuzz testing (fuzzing), robustness testing, and fault injection. The software's operation may slow down, but it should not become unstable, crash, or generate incorrect results. Race conditions may be detected with a stress-test by calling the software simultaneously from a large number of threads or processes, and look for evidence of any unexpected behavior. [shortened at import; the full text is in the CWE entry]
- Detection: Automated Static Analysis - Binary or Bytecode (effectiveness: High) — Highly cost effective: Bytecode Weakness Analysis - including disassembler + source code weakness analysis Cost effective for partial coverage: Binary Weakness Analysis - including disassembler + source code weakness analysis
- Detection: Dynamic Analysis with Automated Results Interpretation (effectiveness: SOAR Partial) — Cost effective for partial coverage: Web Application Scanner Web Services Scanner Database Scanners
- Detection: Dynamic Analysis with Manual Results Interpretation (effectiveness: High) — Highly cost effective: Framework-based Fuzzer Cost effective for partial coverage: Fuzz Tester Monitored Virtual Environment - run potentially malicious code in sandbox / wrapper / virtual machine, see if it does anything suspicious
- Detection: Manual Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Manual Source Code Review (not inspections) Cost effective for partial coverage: Focused Manual Spotcheck - Focused manual analysis of source
- Detection: Automated Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Source code Weakness Analyzer Context-configured Source Code Weakness Analyzer
- Detection: Architecture or Design Review (effectiveness: High) — Highly cost effective: Formal Methods / Correct-By-Construction Cost effective for partial coverage: Inspection (IEEE 1028 standard) (can apply to requirements, design, source code, etc.)
- Mitigation (Architecture and Design): In languages that support it, use synchronization primitives. Only wrap these around critical code to minimize the impact on performance.
- Mitigation (Architecture and Design): Use thread-safe capabilities such as the data access abstraction in Spring.
- Mitigation (Architecture and Design): Minimize the usage of shared resources in order to remove as much complexity as possible from the control flow and to reduce the likelihood of unexpected conditions occurring. Additionally, this will minimize the amount of synchronization necessary and may even help to reduce the likelihood of a denial of service where an attacker may be able to repeatedly trigger a critical section (CWE-400).
- Mitigation (Implementation): When using multithreading and operating on shared variables, only use thread-safe functions.
- Mitigation (Implementation): Use atomic operations on shared variables. Be wary of innocent-looking constructs such as x++. This may appear atomic at the code layer, but it is actually non-atomic at the instruction layer, since it involves a read, followed by a computation, followed by a write.
- Mitigation (Implementation): Use a mutex if available, but be sure to avoid related weaknesses such as CWE-412.
- Mitigation (Implementation): Avoid double-checked locking (CWE-609) and other implementation errors that arise when trying to avoid the overhead of synchronization.
- Mitigation (Implementation): Disable interrupts or signals over critical parts of the code, but also make sure that the code does not go into a large or infinite loop.
- Mitigation (Implementation): Use the volatile type modifier for critical variables to avoid unexpected compiler optimization or reordering. This does not necessarily solve the synchronization problem, but it can help.
- Mitigation (Architecture and Design Operation › Environment Hardening): Run your code using the lowest privileges that are required to accomplish the necessary tasks [REF-76]. If possible, create isolated accounts with limited privileges that are only used for a single task. That way, a successful attack will not immediately give the attacker access to the rest of the software or its environment. For example, database applications rarely need to run as the database administrator, especially in day-to-day operations.
- Observed examples (references only, no descriptions): CVE-2024-38106, CVE-2022-29527, CVE-2021-1782, CVE-2021-0920, CVE-2020-6819, CVE-2019-18827, CVE-2019-1161, CVE-2015-1743, CVE-2014-8273, CVE-2008-5044 and 12 more.

## CWE-367: Time-of-check Time-of-use (TOCTOU) Race Condition

- Abstraction: Base. Status: Incomplete. Cited by the reviewed Odyssey knowledge.
- Description: The product checks the state of a resource before using that resource, but the resource's state can change between the check and the use in a way that invalidates the results of the check.
- Alternate terms: TOCTTOU; TOCCTOU.
- Related weaknesses: ChildOf CWE-362 (Concurrent Execution using Shared Resource with Improper Synchronization) [view 1000, primary]; ChildOf CWE-362 (Concurrent Execution using Shared Resource with Improper Synchronization) [view 1003, primary].
- Ordinality: Primary.
- Introduced in: Implementation — This weakness can be security-relevant when an attacker can influence the state of the resource between check and use. This can happen with shared resources such as files, memory, or even variables in multithreaded programs.
- Consequence: scope Integrity, Other; impact Alter Execution Logic, Unexpected State.
- Consequence: scope Integrity, Other; impact Modify Application Data, Modify Files or Directories, Modify Memory, Other.
- Consequence: scope Integrity, Other; impact Other.
- Consequence: scope Non-Repudiation; impact Hide Activities.
- Consequence: scope Non-Repudiation, Other; impact Other.
- Consequence: scope Other; impact Unexpected State.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Implementation): The most basic advice for TOCTOU vulnerabilities is to not perform a check before the use. This does not resolve the underlying issue of the execution of a function on a resource whose state and identity cannot be assured, but it does help to limit the false sense of security given by the check.
- Mitigation (Implementation): When the file being altered is owned by the current user and group, set the effective gid and uid to that of the current user and group when executing this statement.
- Mitigation (Architecture and Design): Limit the interleaving of operations on files from multiple processes.
- Mitigation (Implementation Architecture and Design): If you cannot perform operations atomically and you must share access to the resource between multiple processes or threads, then try to limit the amount of time (CPU cycles) between the check and use of the resource. This will not fix the problem, but it could make it more difficult for an attack to succeed.
- Mitigation (Implementation): Recheck the resource after the use call to verify that the action was taken appropriately.
- Mitigation (Architecture and Design): Ensure that some environmental locking mechanism can be used to protect resources effectively.
- Mitigation (Implementation): Ensure that locking occurs before the check, as opposed to afterwards, such that the resource, as checked, is the same as it is when in use.
- Observed examples (references only, no descriptions): CVE-2015-1743, CVE-2003-0813, CVE-2004-0594, CVE-2008-2958, CVE-2008-1570.

## CWE-441: Unintended Proxy or Intermediary

- Abstraction: Class. Status: Draft. Included as the parent of a cited weakness.
- Description: The product receives a request, message, or directive from an upstream component, but the product does not sufficiently preserve the original source of the request before forwarding the request to an external actor that is outside of the product's control sphere.
- Alternate terms: Confused Deputy.
- Related weaknesses: ChildOf CWE-610 (Externally Controlled Reference to a Resource in Another Sphere) [view 1000, primary]; CanPrecede CWE-668 (Exposure of Resource to Wrong Sphere) [view 1000].
- Ordinality: Primary, Resultant.
- Introduced in: Architecture and Design — REALIZATION: This weakness is caused during implementation of an architectural security tactic.
- Introduced in: Architecture and Design — Since proxy functionality and message-forwarding often serve a legitimate purpose, this issue only becomes a vulnerability when: The product runs with different privileges or on a different system, or otherwise has different levels of access than the upstream component; The attacker is prevented from making the request directly to the target; and The attacker can create a request that the proxy does not explicitly intend to be forwarded on the behalf of the requester. Such a request might point to an unexpected hostname, port number, hardware IP, or service. Or, the request might be sent to an allowed service, but the request could contain disallowed directives, commands, or resources.
- Consequence: scope Non-Repudiation, Access Control; impact Gain Privileges or Assume Identity, Hide Activities, Execute Unauthorized Code or Commands, Bypass Protection Mechanism.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Architecture and Design): Enforce the use of strong mutual authentication mechanism between the two parties.
- Mitigation (Architecture and Design): Whenever a product is an intermediary or proxy for transactions between two other components, the proxy core should not drop the identity of the initiator of the transaction. The immutability of the identity of the initiator must be maintained and should be forwarded all the way to the target.
- Observed examples (references only, no descriptions): CVE-1999-0017, CVE-1999-0168, CVE-2005-0315, CVE-2002-1484, CVE-2004-2061, CVE-2001-1484, CVE-2010-1637, CVE-2009-0037.

## CWE-502: Deserialization of Untrusted Data

- Abstraction: Base. Status: Draft. Cited by the reviewed Odyssey knowledge.
- Description: The product deserializes untrusted data without sufficiently ensuring that the resulting data will be valid.
- Alternate terms: Marshaling/Marshalling, Unmarshaling/Unmarshalling; Pickling, Unpickling; PHP Object Injection.
- Background: Serialization and deserialization refer to the process of taking program-internal object-related data, packaging it in a way that allows the data to be externally stored or transferred (serialization), then extracting the serialized data to reconstruct the original object (deserialization).
- Related weaknesses: ChildOf CWE-913 (Improper Control of Dynamically-Managed Code Resources) [view 1000, primary]; ChildOf CWE-913 (Improper Control of Dynamically-Managed Code Resources) [view 1003, primary]; PeerOf CWE-915 (Improperly Controlled Modification of Dynamically-Determined Object Attributes) [view 1000].
- Ordinality: Primary, Resultant.
- Introduced in: Architecture and Design — OMISSION: This weakness is caused by missing a security tactic during the architecture and design phase.
- Introduced in: Implementation
- Consequence: scope Integrity; impact Modify Application Data, Unexpected State.
- Consequence: scope Availability; impact DoS: Resource Consumption (CPU).
- Consequence: scope Other; impact Varies by Context.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Architecture and Design Implementation): If available, use the signing/sealing features of the programming language to assure that deserialized data has not been tainted. For example, a hash-based message authentication code (HMAC) could be used to ensure that data has not been modified.
- Mitigation (Implementation): When deserializing data, populate a new object rather than just deserializing. The result is that the data flows through safe input validation and that the functions are safe.
- Mitigation (Implementation): Explicitly define a final object() to prevent deserialization.
- Mitigation (Architecture and Design Implementation): Make fields transient to protect them from deserialization. An attempt to serialize and then deserialize a class containing transient fields will result in NULLs where the transient data should be. This is an excellent way to prevent time, environment-based, or sensitive variables from being carried over and used improperly.
- Mitigation (Implementation): Avoid having unnecessary types or gadgets (a sequence of instances and method invocations that can self-execute during the deserialization process, often found in libraries) available that can be leveraged for malicious ends. This limits the potential for unintended or unauthorized types and gadgets to be leveraged by the attacker. Add only acceptable classes to an allowlist. Note: new gadgets are constantly being discovered, so this alone is not a sufficient mitigation.
- Mitigation (Architecture and Design Implementation): Employ cryptography of the data or code for protection. However, it's important to note that it would still be client-side security. This is risky because if the client is compromised then the security implemented on the client (the cryptography) can be bypassed.
- Mitigation (Operation › Firewall › Moderate): Use an application firewall that can detect attacks against this weakness. It can be beneficial in cases in which the code cannot be fixed (because it is controlled by a third party), as an emergency prevention measure while more comprehensive software assurance measures are applied, or to provide defense in depth [REF-1481].
- Observed examples (references only, no descriptions): CVE-2024-37052, CVE-2024-37288, CVE-2024-9314, CVE-2019-12799, CVE-2015-8103, CVE-2015-4852, CVE-2013-1465, CVE-2012-3527, CVE-2012-0911, CVE-2011-2520 and 2 more.

## CWE-532: Insertion of Sensitive Information into Log File

- Abstraction: Base. Status: Incomplete. Cited by the reviewed Odyssey knowledge.
- Description: The product writes sensitive information to a log file.
- Related weaknesses: ChildOf CWE-538 (Insertion of Sensitive Information into Externally-Accessible File or Directory) [view 1000, primary]; ChildOf CWE-200 (Exposure of Sensitive Information to an Unauthorized Actor) [view 1003, primary].
- Ordinality: Primary, Resultant.
- Introduced in: Architecture and Design — COMMISSION: This weakness refers to an incorrect design related to an architectural security tactic.
- Introduced in: Implementation
- Introduced in: Operation
- Consequence: scope Confidentiality; impact Read Application Data.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Architecture and Design Implementation): Consider seriously the sensitivity of the information written into log files. Do not write secrets into the log files.
- Mitigation (Distribution): Remove debug log files before deploying the application into production.
- Mitigation (Operation): Protect log files against unauthorized read/write.
- Mitigation (Implementation): Adjust configurations appropriately when software is transitioned from a debug state to production.
- Observed examples (references only, no descriptions): CVE-2017-9615, CVE-2018-1999036.

## CWE-538: Insertion of Sensitive Information into Externally-Accessible File or Directory

- Abstraction: Base. Status: Draft. Included as the parent of a cited weakness.
- Description: The product places sensitive information into files or directories that are accessible to actors who are allowed to have access to the files, but not to the sensitive information.
- Related weaknesses: ChildOf CWE-200 (Exposure of Sensitive Information to an Unauthorized Actor) [view 1000, primary].
- Ordinality: Primary.
- Introduced in: Implementation — OMISSION: This weakness is caused by missing a security tactic during the architecture and design phase.
- Introduced in: Operation — OMISSION: This weakness is caused by missing a security tactic during the architecture and design phase.
- Consequence: scope Confidentiality; impact Read Files or Directories.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Architecture and Design Operation System Configuration): Do not expose file and directory information to the user.
- Observed examples (references only, no descriptions): CVE-2018-1999036.

## CWE-573: Improper Following of Specification by Caller

- Abstraction: Class. Status: Draft. Included as the parent of a cited weakness.
- Description: The product does not follow or incorrectly follows the specifications as required by the implementation language, environment, framework, protocol, or platform.
- Related weaknesses: ChildOf CWE-710 (Improper Adherence to Coding Standards) [view 1000, primary].
- Ordinality: Primary.
- Introduced in: Implementation
- Consequence: scope Other; impact Quality Degradation, Varies by Context.
- Detection: Automated Static Analysis — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Implementation): When leveraging external functionality, such as an API, it is important that the caller does so in accordance with the requirements of the external functionality.
- Observed examples (references only, no descriptions): CVE-2006-7140, CVE-2006-4339.

## CWE-601: URL Redirection to Untrusted Site

- Abstraction: Base. Status: Draft. Cited by the reviewed Odyssey knowledge.
- Description: The web application accepts a user-controlled input that specifies a link to an external site, and uses that link in a redirect.
- Alternate terms: Open Redirect; Cross-site Redirect; Cross-domain Redirect; Unvalidated Redirect; Drive-by download.
- Background: Phishing is a general term for deceptive attempts to coerce private information from users that will be used for identity theft.
- Related weaknesses: ChildOf CWE-610 (Externally Controlled Reference to a Resource in Another Sphere) [view 1000, primary]; ChildOf CWE-610 (Externally Controlled Reference to a Resource in Another Sphere) [view 1003, primary].
- Ordinality: Primary.
- Introduced in: Architecture and Design — OMISSION: This weakness is caused by missing a security tactic during the architecture and design phase.
- Introduced in: Implementation
- Consequence: scope Access Control; impact Bypass Protection Mechanism, Gain Privileges or Assume Identity.
- Consequence: scope Access Control, Confidentiality, Other; impact Bypass Protection Mechanism, Gain Privileges or Assume Identity, Other.
- Detection: Manual Static Analysis (effectiveness: High) — Since this weakness does not typically appear frequently within a single software package, manual white box techniques may be able to provide sufficient code coverage and reduction of false positives if all potentially-vulnerable operations can be assessed within limited time constraints.
- Detection: Automated Dynamic Analysis — Automated black box tools that supply URLs to every input may be able to spot Location header modifications, but test case coverage is a factor, and custom redirects may not be detected.
- Detection: Automated Static Analysis — Automated static analysis tools may not be able to determine whether input influences the beginning of a URL, which is important for reducing false positives.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Detection: Automated Static Analysis - Binary or Bytecode (effectiveness: High) — Highly cost effective: Bytecode Weakness Analysis - including disassembler + source code weakness analysis Binary Weakness Analysis - including disassembler + source code weakness analysis
- Detection: Dynamic Analysis with Automated Results Interpretation (effectiveness: High) — Highly cost effective: Web Application Scanner Web Services Scanner Database Scanners
- Detection: Dynamic Analysis with Manual Results Interpretation (effectiveness: High) — Highly cost effective: Fuzz Tester Framework-based Fuzzer
- Detection: Manual Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Manual Source Code Review (not inspections)
- Detection: Automated Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Source code Weakness Analyzer Context-configured Source Code Weakness Analyzer
- Detection: Architecture or Design Review (effectiveness: High) — Highly cost effective: Formal Methods / Correct-By-Construction Cost effective for partial coverage: Inspection (IEEE 1028 standard) (can apply to requirements, design, source code, etc.)
- Mitigation (Implementation › Input Validation): Assume all input is malicious. Use an accept known good input validation strategy, i.e., use a list of acceptable inputs that strictly conform to specifications. Reject any input that does not strictly conform to specifications, or transform it into something that does. When performing input validation, consider all potentially relevant properties, including length, type of input, the full range of acceptable values, missing or extra inputs, syntax, consistency across related fields, and conformance to business rules. [shortened at import; the full text is in the CWE entry]
- Mitigation (Architecture and Design): Use an intermediate disclaimer page that provides the user with a clear warning that they are leaving the current site. Implement a long timeout before the redirect occurs, or force the user to click on the link. Be careful to avoid XSS problems (CWE-79) when generating the disclaimer page.
- Mitigation (Architecture and Design › Enforcement by Conversion): When the set of acceptable objects, such as filenames or URLs, is limited or known, create a mapping from a set of fixed input values (such as numeric IDs) to the actual filenames or URLs, and reject all other inputs. For example, ID 1 could map to /login.asp and ID 2 could map to http://www.example.com/. Features such as the ESAPI AccessReferenceMap [REF-45] provide this capability.
- Mitigation (Architecture and Design): Ensure that no externally-supplied requests are honored by requiring that all redirect requests include a unique nonce generated by the application [REF-483]. Be sure that the nonce is not predictable (CWE-330).
- Mitigation (Architecture and Design Implementation › Attack Surface Reduction): Understand all the potential areas where untrusted inputs can enter your software: parameters or arguments, cookies, anything read from the network, environment variables, reverse DNS lookups, query results, request headers, URL components, e-mail, files, filenames, databases, and any external systems that provide data to the application. Remember that such inputs may be obtained indirectly through API calls. Many open redirect problems occur because the programmer assumed that certain inputs could not be modified, such as cookies and hidden form fields.
- Mitigation (Operation › Firewall › Moderate): Use an application firewall that can detect attacks against this weakness. It can be beneficial in cases in which the code cannot be fixed (because it is controlled by a third party), as an emergency prevention measure while more comprehensive software assurance measures are applied, or to provide defense in depth [REF-1481].
- Observed examples (references only, no descriptions): CVE-2005-4206, CVE-2008-2951, CVE-2008-2052, CVE-2020-11053.

## CWE-610: Externally Controlled Reference to a Resource in Another Sphere

- Abstraction: Class. Status: Draft. Included as the parent of a cited weakness.
- Description: The product uses an externally controlled name or reference that resolves to a resource that is outside of the intended control sphere.
- Related weaknesses: ChildOf CWE-664 (Improper Control of a Resource Through its Lifetime) [view 1000, primary].
- Ordinality: Primary, Resultant.
- Introduced in: Architecture and Design — COMMISSION: This weakness refers to an incorrect design related to an architectural security tactic.
- Consequence: scope Confidentiality, Integrity; impact Read Application Data, Modify Application Data.
- Consequence: scope Access Control; impact Gain Privileges or Assume Identity; likelihood High.
- Observed examples (references only, no descriptions): CVE-2022-3032, CVE-2022-45918, CVE-2018-1000613, CVE-2020-11053, CVE-2022-42745, CVE-2004-2331.

## CWE-611: Improper Restriction of XML External Entity Reference

- Abstraction: Base. Status: Draft. Cited by the reviewed Odyssey knowledge.
- Description: The product processes an XML document that can contain XML entities with URIs that resolve to documents outside of the intended sphere of control, causing the product to embed incorrect documents into its output.
- Alternate terms: XXE.
- Background: XML documents optionally contain a Document Type Definition (DTD), which, among other features, enables the definition of XML entities. It is possible to define an entity by providing a substitution string in the form of a URI. The XML parser can access the contents of this URI and embed these contents back into the XML document for further processing.
- Related weaknesses: ChildOf CWE-610 (Externally Controlled Reference to a Resource in Another Sphere) [view 1000, primary]; ChildOf CWE-610 (Externally Controlled Reference to a Resource in Another Sphere) [view 1003, primary]; PeerOf CWE-441 (Unintended Proxy or Intermediary) [view 1000].
- Ordinality: Primary.
- Introduced in: Implementation — REALIZATION: This weakness is caused during implementation of an architectural security tactic.
- Consequence: scope Confidentiality; impact Read Application Data, Read Files or Directories.
- Consequence: scope Integrity; impact Bypass Protection Mechanism.
- Consequence: scope Availability; impact DoS: Resource Consumption (CPU), DoS: Resource Consumption (Memory).
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Implementation System Configuration): Many XML parsers and validators can be configured to disable external entity expansion.
- Observed examples (references only, no descriptions): CVE-2022-42745, CVE-2005-1306, CVE-2012-5656, CVE-2012-2239, CVE-2012-3489, CVE-2012-4399, CVE-2012-3363, CVE-2012-0037, CVE-2011-4107, CVE-2010-3322 and 1 more.

## CWE-662: Improper Synchronization

- Abstraction: Class. Status: Draft. Included as the parent of a cited weakness.
- Description: The product utilizes multiple threads, processes, components, or systems to allow temporary access to a shared resource that can only be exclusive to one process at a time, but it does not properly synchronize these actions, which might cause simultaneous accesses of this resource by multiple threads or processes.
- Extended description: Synchronization mechanisms vary widely, but they may include locking, mutexes, and semaphores.
- Background: Synchronization refers to a variety of behaviors and mechanisms that allow two or more independently-operating processes or threads to ensure that they operate on shared resources in predictable ways that do not interfere with each other. Some shared resource operations cannot be executed atomically; that is, multiple steps must be guaranteed to execute sequentially, without any interference by other processes.
- Related weaknesses: ChildOf CWE-664 (Improper Control of a Resource Through its Lifetime) [view 1000, primary]; ChildOf CWE-691 (Insufficient Control Flow Management) [view 1000]; CanPrecede CWE-362 (Concurrent Execution using Shared Resource with Improper Synchronization) [view 1000].
- Ordinality: Primary.
- Introduced in: Architecture and Design
- Introduced in: Implementation
- Consequence: scope Integrity, Confidentiality, Other; impact Modify Application Data, Modify Memory, Read Application Data, Alter Execution Logic.
- Consequence: scope Availability; impact DoS: Crash, Exit, or Restart, DoS: Instability.
- Detection: Automated Static Analysis — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Implementation): Use industry standard APIs to synchronize your code.
- Observed examples (references only, no descriptions): CVE-2021-1782, CVE-2009-0935.

## CWE-671: Lack of Administrator Control over Security

- Abstraction: Class. Status: Draft. Included as the parent of a cited weakness.
- Description: The product uses security features in a way that prevents the product's administrator from tailoring security settings to reflect the environment in which the product is being used.
- Extended description: If the product's administrator does not have the ability to manage security-related decisions at all times, then protecting the product from outside threats - including the product's developer - can become impossible. For example, a hard-coded account name and password cannot be changed by the administrator, thus exposing that product to attacks that the administrator can not prevent.
- Related weaknesses: ChildOf CWE-657 (Violation of Secure Design Principles) [view 1000, primary].
- Ordinality: Primary.
- Introduced in: Architecture and Design — OMISSION: This weakness is caused by missing a security tactic during the architecture and design phase.
- Introduced in: Implementation
- Consequence: scope Other; impact Varies by Context.
- Observed examples (references only, no descriptions): CVE-2022-29953, CVE-2000-0127.

## CWE-674: Uncontrolled Recursion

- Abstraction: Class. Status: Draft. Cited by the reviewed Odyssey knowledge.
- Description: The product does not properly control the amount of recursion that takes place, consuming excessive resources, such as allocated memory or the program stack.
- Alternate terms: Stack Exhaustion.
- Related weaknesses: ChildOf CWE-834 (Excessive Iteration) [view 1000, primary].
- Ordinality: Primary, Resultant.
- Introduced in: Implementation — The uncontrolled recursion is often due to an improper or missing conditional
- Consequence: scope Availability; impact DoS: Resource Consumption (CPU), DoS: Resource Consumption (Memory).
- Consequence: scope Confidentiality; impact Read Application Data.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Implementation › Moderate): Ensure that an end condition will be reached under all logic conditions. The end condition may include checking against the depth of recursion and exiting with an error if the recursion goes too deep. The complexity of the end condition contributes to the effectiveness of this action.
- Mitigation (Implementation › Limited): Increase the stack size.
- Observed examples (references only, no descriptions): CVE-2007-1285, CVE-2007-3409, CVE-2016-10707, CVE-2016-3627, CVE-2019-15118.

## CWE-693: Protection Mechanism Failure

- Abstraction: Pillar. Status: Draft. Included as the parent of a cited weakness.
- Description: The product does not use or incorrectly uses a protection mechanism that provides sufficient defense against directed attacks against the product.
- Ordinality: Primary, Resultant.
- Introduced in: Architecture and Design
- Introduced in: Implementation
- Introduced in: Operation
- Consequence: scope Access Control; impact Bypass Protection Mechanism.

## CWE-706: Use of Incorrectly-Resolved Name or Reference

- Abstraction: Class. Status: Incomplete. Included as the parent of a cited weakness.
- Description: The product uses a name or reference to access a resource, but the name/reference resolves to a resource that is outside of the intended control sphere.
- Related weaknesses: ChildOf CWE-664 (Improper Control of a Resource Through its Lifetime) [view 1000, primary]; PeerOf CWE-99 (Improper Control of Resource Identifiers) [view 1000].
- Ordinality: Primary.
- Introduced in: Architecture and Design
- Introduced in: Implementation
- Consequence: scope Confidentiality, Integrity; impact Read Application Data, Modify Application Data.
- Detection: Automated Static Analysis — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)

## CWE-798: Use of Hard-coded Credentials

- Abstraction: Base. Status: Draft. Cited by the reviewed Odyssey knowledge.
- Description: The product contains hard-coded credentials, such as a password or cryptographic key.
- Related weaknesses: ChildOf CWE-1391 (Use of Weak Credentials) [view 1000, primary]; ChildOf CWE-287 (Improper Authentication) [view 1003, primary]; ChildOf CWE-344 (Use of Invariant Value in Dynamically Changing Context) [view 1000]; ChildOf CWE-671 (Lack of Administrator Control over Security) [view 1000]; PeerOf CWE-257 (Storing Passwords in a Recoverable Format) [view 1000].
- Ordinality: Primary.
- Introduced in: Architecture and Design — REALIZATION: This weakness is caused during implementation of an architectural security tactic.
- Consequence: scope Access Control; impact Bypass Protection Mechanism.
- Consequence: scope Integrity, Confidentiality, Availability, Access Control, Other; impact Read Application Data, Gain Privileges or Assume Identity, Execute Unauthorized Code or Commands, Other.
- Detection: Black Box (effectiveness: Moderate) — Credential storage in configuration files is findable using black box methods, but the use of hard-coded credentials for an incoming authentication routine typically involves an account that is not visible outside of the code.
- Detection: Automated Static Analysis — Automated white box techniques have been published for detecting hard-coded credentials for incoming authentication, but there is some expert disagreement regarding their effectiveness and applicability to a broad range of methods.
- Detection: Manual Static Analysis — This weakness may be detectable using manual code analysis. Unless authentication is decentralized and applied throughout the product, there can be sufficient time for the analyst to find incoming authentication routines and examine the program logic looking for usage of hard-coded credentials. Configuration files could also be analyzed.
- Detection: Manual Dynamic Analysis — For hard-coded credentials in incoming authentication: use monitoring tools that examine the product's process as it interacts with the operating system and the network. This technique is useful in cases when source code is unavailable, if the product was not developed by you, or if you want to verify that the build phase did not introduce any new weaknesses. [shortened at import; the full text is in the CWE entry]
- Detection: Automated Static Analysis - Binary or Bytecode (effectiveness: SOAR Partial) — Cost effective for partial coverage: Bytecode Weakness Analysis - including disassembler + source code weakness analysis Binary Weakness Analysis - including disassembler + source code weakness analysis
- Detection: Manual Static Analysis - Binary or Bytecode (effectiveness: High) — Highly cost effective: Binary / Bytecode disassembler - then use manual analysis for vulnerabilities & anomalies
- Detection: Dynamic Analysis with Manual Results Interpretation (effectiveness: SOAR Partial) — Cost effective for partial coverage: Network Sniffer Forced Path Execution
- Detection: Manual Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Focused Manual Spotcheck - Focused manual analysis of source Manual Source Code Review (not inspections)
- Detection: Automated Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Source code Weakness Analyzer Context-configured Source Code Weakness Analyzer
- Detection: Automated Static Analysis (effectiveness: SOAR Partial) — Cost effective for partial coverage: Configuration Checker
- Detection: Architecture or Design Review (effectiveness: High) — Highly cost effective: Inspection (IEEE 1028 standard) (can apply to requirements, design, source code, etc.) Formal Methods / Correct-By-Construction
- Mitigation (Architecture and Design): For outbound authentication: store passwords, keys, and other credentials outside of the code in a strongly-protected, encrypted configuration file or database that is protected from access by all outsiders, including other local users on the same system. Properly protect the key (CWE-320). If you cannot use encryption to protect the file, then make sure that the permissions are as restrictive as possible [REF-7]. In Windows environments, the Encrypted File System (EFS) may provide some protection.
- Mitigation (Architecture and Design): For inbound authentication: Rather than hard-code a default username and password, key, or other authentication credentials for first time logins, utilize a first login mode that requires the user to enter a unique strong password or key.
- Mitigation (Architecture and Design): If the product must contain hard-coded credentials or they cannot be removed, perform access control checks and limit which entities can access the feature that requires the hard-coded credentials. For example, a feature might only be enabled through the system console instead of through a network connection.
- Mitigation (Architecture and Design): For inbound authentication using passwords: apply strong one-way hashes to passwords and store those hashes in a configuration file or database with appropriate access control. That way, theft of the file/database still requires the attacker to try to crack the password. When handling an incoming password during authentication, take the hash of the password and compare it to the saved hash. Use randomly assigned salts for each separate hash that is generated. This increases the amount of computation that an attacker needs to conduct a brute-force attack, possibly limiting the effectiveness of the rainbow table method.
- Mitigation (Architecture and Design): For front-end to back-end connections: Three solutions are possible, although none are complete. The first suggestion involves the use of generated passwords or keys that are changed automatically and must be entered at given time intervals by a system administrator. These passwords will be held in memory and only be valid for the time intervals. Next, the passwords or keys should be limited at the back end to only performing actions valid for the front end, as opposed to having full access. Finally, the messages sent should be tagged and checksummed with time sensitive values so as to prevent replay-style attacks.
- Observed examples (references only, no descriptions): CVE-2022-40263, CVE-2022-29953, CVE-2022-29960, CVE-2022-29964, CVE-2022-30997, CVE-2022-30314, CVE-2022-30271, CVE-2021-37555, CVE-2021-35033, CVE-2012-3503 and 10 more.

## CWE-834: Excessive Iteration

- Abstraction: Class. Status: Incomplete. Included as the parent of a cited weakness.
- Description: The product performs an iteration or loop without sufficiently limiting the number of times that the loop is executed.
- Related weaknesses: ChildOf CWE-691 (Insufficient Control Flow Management) [view 1000, primary].
- Ordinality: Primary, Resultant.
- Introduced in: Implementation
- Consequence: scope Availability; impact DoS: Resource Consumption (CPU), DoS: Resource Consumption (Memory), DoS: Amplification, DoS: Crash, Exit, or Restart.
- Detection: Dynamic Analysis with Manual Results Interpretation (effectiveness: SOAR Partial) — Cost effective for partial coverage: Fuzz Tester Framework-based Fuzzer Forced Path Execution
- Detection: Manual Static Analysis - Source Code (effectiveness: SOAR Partial) — Cost effective for partial coverage: Focused Manual Spotcheck - Focused manual analysis of source Manual Source Code Review (not inspections)
- Detection: Automated Static Analysis - Source Code (effectiveness: High) — Highly cost effective: Context-configured Source Code Weakness Analyzer
- Detection: Architecture or Design Review (effectiveness: High) — Highly cost effective: Inspection (IEEE 1028 standard) (can apply to requirements, design, source code, etc.)
- Observed examples (references only, no descriptions): CVE-2011-1027, CVE-2006-6499.

## CWE-835: Loop with Unreachable Exit Condition

- Abstraction: Base. Status: Incomplete. Cited by the reviewed Odyssey knowledge.
- Description: The product contains an iteration or loop with an exit condition that cannot be reached, i.e., an infinite loop.
- Alternate terms: Infinite Loop.
- Related weaknesses: ChildOf CWE-834 (Excessive Iteration) [view 1000, primary]; ChildOf CWE-834 (Excessive Iteration) [view 1003, primary].
- Ordinality: Primary.
- Introduced in: Implementation
- Consequence: scope Availability; impact DoS: Resource Consumption (CPU), DoS: Resource Consumption (Memory), DoS: Amplification.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Observed examples (references only, no descriptions): CVE-2025-32399, CVE-2022-22224, CVE-2022-25304, CVE-2011-1027, CVE-2011-1142, CVE-2011-1002, CVE-2006-6499, CVE-2010-4476, CVE-2010-4645, CVE-2010-2534 and 2 more.

## CWE-863: Incorrect Authorization

- Abstraction: Class. Status: Incomplete. Cited by the reviewed Odyssey knowledge.
- Description: The product performs an authorization check when an actor attempts to access a resource or perform an action, but it does not correctly perform the check.
- Alternate terms: AuthZ.
- Background: An access control list (ACL) represents who/what has permissions to a given object. Different operating systems implement (ACLs) in different ways. In UNIX, there are three types of permissions: read, write, and execute. Users are divided into three classes for file access: owner, group owner, and all other users where each class has a separate set of rights. In Windows NT, there are four basic types of permissions for files: No access, Read access, Change access, and Full control. Windows NT extends the concept of three types of users in UNIX to include a list of users and groups along with their associated permissions. A user can create an object (file) and assign specified permissions to that object.
- Related weaknesses: ChildOf CWE-285 (Improper Authorization) [view 1000, primary]; ChildOf CWE-284 (Improper Access Control) [view 1340, primary].
- Ordinality: Primary, Resultant.
- Introduced in: Architecture and Design — Authorization weaknesses may arise when a single-user application is ported to a multi-user environment.
- Introduced in: Implementation — REALIZATION: This weakness is caused during implementation of an architectural security tactic. A developer may introduce authorization weaknesses because of a lack of understanding about the underlying technologies. For example, a developer may assume that attackers cannot modify certain inputs such as headers or cookies.
- Introduced in: Operation
- Consequence: scope Confidentiality; impact Read Application Data, Read Files or Directories.
- Consequence: scope Integrity; impact Modify Application Data, Modify Files or Directories.
- Consequence: scope Access Control; impact Gain Privileges or Assume Identity, Bypass Protection Mechanism.
- Consequence: scope Confidentiality, Integrity, Availability; impact Execute Unauthorized Code or Commands.
- Consequence: scope Availability; impact DoS: Crash, Exit, or Restart, DoS: Resource Consumption (CPU), DoS: Resource Consumption (Memory), DoS: Resource Consumption (Other).
- Detection: Automated Static Analysis (effectiveness: Limited) — Automated static analysis is useful for detecting commonly-used idioms for authorization. A tool may be able to analyze related configuration files, such as .htaccess in Apache web servers, or detect the usage of commonly-used authorization libraries. Generally, automated static analysis tools have difficulty detecting custom authorization schemes. Even if they can be customized to recognize these schemes, they might not be able to tell whether the scheme correctly performs the authorization in a way that cannot be bypassed or subverted by an attacker.
- Detection: Automated Dynamic Analysis — Automated dynamic analysis may not be able to find interfaces that are protected by authorization checks, even if those checks contain weaknesses.
- Detection: Manual Analysis (effectiveness: Moderate) — This weakness can be detected using tools and techniques that require manual (human) analysis, such as penetration testing, threat modeling, and interactive tools that allow the tester to record and modify an active session. Specifically, manual static analysis is useful for evaluating the correctness of custom authorization mechanisms.
- Detection: Manual Static Analysis - Binary or Bytecode (effectiveness: SOAR Partial) — Cost effective for partial coverage: Binary / Bytecode disassembler - then use manual analysis for vulnerabilities & anomalies
- Detection: Dynamic Analysis with Automated Results Interpretation (effectiveness: SOAR Partial) — Cost effective for partial coverage: Web Application Scanner Web Services Scanner Database Scanners
- Detection: Dynamic Analysis with Manual Results Interpretation (effectiveness: SOAR Partial) — Cost effective for partial coverage: Host Application Interface Scanner Fuzz Tester Framework-based Fuzzer Forced Path Execution Monitored Virtual Environment - run potentially malicious code in sandbox / wrapper / virtual machine, see if it does anything suspicious
- Detection: Manual Static Analysis - Source Code (effectiveness: SOAR Partial) — Cost effective for partial coverage: Focused Manual Spotcheck - Focused manual analysis of source Manual Source Code Review (not inspections)
- Detection: Automated Static Analysis - Source Code (effectiveness: SOAR Partial) — Cost effective for partial coverage: Context-configured Source Code Weakness Analyzer
- Detection: Architecture or Design Review (effectiveness: High) — Highly cost effective: Formal Methods / Correct-By-Construction Cost effective for partial coverage: Inspection (IEEE 1028 standard) (can apply to requirements, design, source code, etc.)
- Mitigation (Architecture and Design): Divide the product into anonymous, normal, privileged, and administrative areas. Reduce the attack surface by carefully mapping roles with data and functionality. Use role-based access control (RBAC) [REF-229] to enforce the roles at the appropriate boundaries. Note that this approach may not protect against horizontal authorization, i.e., it will not protect a user from attacking others with the same role.
- Mitigation (Architecture and Design): Ensure that access control checks are performed related to the business logic. These checks may be different than the access control checks that are applied to more generic resources such as files, connections, processes, memory, and database records. For example, a database may restrict access for medical records to a specific database user, but each record might only be intended to be accessible to the patient and the patient's doctor [REF-7].
- Mitigation (Architecture and Design › Libraries or Frameworks): Use a vetted library or framework that does not allow this weakness to occur or provides constructs that make this weakness easier to avoid. For example, consider using authorization frameworks such as the JAAS Authorization Framework [REF-233] and the OWASP ESAPI Access Control feature [REF-45].
- Mitigation (Architecture and Design): For web applications, make sure that the access control mechanism is enforced correctly at the server side on every page. Users should not be able to access any unauthorized functionality or information by simply requesting direct access to that page. One way to do this is to ensure that all pages containing sensitive information are not cached, and that all such pages restrict access to requests that are accompanied by an active and authenticated session token associated with a user who has the required permissions to access that page.
- Mitigation (System Configuration Installation): Use the access control capabilities of your operating system and server environment and define your access control lists accordingly. Use a default deny policy when defining these ACLs.
- Observed examples (references only, no descriptions): CVE-2025-24839, CVE-2025-32796, CVE-2021-39155, CVE-2019-15900, CVE-2009-2213, CVE-2009-0034, CVE-2008-6123, CVE-2008-7109, CVE-2008-3424, CVE-2008-4577 and 3 more.

## CWE-913: Improper Control of Dynamically-Managed Code Resources

- Abstraction: Class. Status: Incomplete. Included as the parent of a cited weakness.
- Description: The product does not properly restrict reading from or writing to dynamically-managed code resources such as variables, objects, classes, attributes, functions, or executable instructions or statements.
- Background: Many languages offer powerful features that allow the programmer to dynamically create or modify existing code, or resources used by code such as variables and objects. While these features can offer significant flexibility and reduce development time, they can be extremely dangerous if attackers can directly influence these code resources in unexpected ways.
- Related weaknesses: ChildOf CWE-664 (Improper Control of a Resource Through its Lifetime) [view 1000, primary].
- Ordinality: Primary.
- Introduced in: Architecture and Design
- Introduced in: Implementation
- Consequence: scope Integrity; impact Execute Unauthorized Code or Commands.
- Consequence: scope Other, Integrity; impact Varies by Context, Alter Execution Logic.
- Detection: Fuzzing (effectiveness: High) — Fuzz testing (fuzzing) is a powerful technique for generating large numbers of diverse inputs - either randomly or algorithmically - and dynamically invoking the code with those inputs. Even with random inputs, it is often capable of generating unexpected results such as crashes, memory corruption, or resource consumption. Fuzzing effectively produces repeatable test cases that clearly indicate bugs, which helps developers to diagnose the issues.
- Mitigation (Implementation › Input Validation): For any externally-influenced input, check the input against an allowlist of acceptable values.
- Mitigation (Implementation Architecture and Design › Refactoring): Refactor the code so that it does not need to be dynamically managed.
- Observed examples (references only, no descriptions): CVE-2022-2054, CVE-2018-1000613, CVE-2015-8103, CVE-2006-7079, CVE-2012-2055.

## CWE-918: Server-Side Request Forgery

- Abstraction: Base. Status: Incomplete. Cited by the reviewed Odyssey knowledge.
- Description: The web server receives a URL or similar request from an upstream component and retrieves the contents of this URL, but it does not sufficiently ensure that the request is being sent to the expected destination.
- Alternate terms: XSPA; SSRF.
- Related weaknesses: ChildOf CWE-441 (Unintended Proxy or Intermediary) [view 1000, primary]; ChildOf CWE-610 (Externally Controlled Reference to a Resource in Another Sphere) [view 1003, primary].
- Ordinality: Resultant.
- Introduced in: Architecture and Design
- Introduced in: Implementation
- Consequence: scope Confidentiality; impact Read Application Data.
- Consequence: scope Integrity; impact Execute Unauthorized Code or Commands.
- Consequence: scope Access Control; impact Bypass Protection Mechanism.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Implementation Operation): If there is a known list of applications, IP, hostname, and/or domains to which the product is allowed to communicate, then use allowlists to ensure that outgoing requests are restricted to these known entities. The allowlists could be in the application code or possibly enforced by firewalls or network segmentation [REF-1511].
- Mitigation (Implementation Operation › Moderate): If the product is expected to be able to connect to arbitrary IP addresses or domains, consider using a denylist that includes private network addresses, internal domain names, etc. The denylist could be in the application code or possibly enforced by firewalls or network segmentation [REF-1511].
- Mitigation (Implementation › Input Validation): Assume all input is malicious. Use an accept known good input validation strategy, i.e., use a list of acceptable inputs that strictly conform to specifications. Reject any input that does not strictly conform to specifications, or transform it into something that does. When performing input validation, consider all potentially relevant properties, including length, type of input, the full range of acceptable values, missing or extra inputs, syntax, consistency across related fields, and conformance to business rules. [shortened at import; the full text is in the CWE entry]
- Observed examples (references only, no descriptions): CVE-2026-33626, CVE-2024-3095, CVE-2023-32786, CVE-2021-26855, CVE-2021-21973, CVE-2016-4029, CVE-2002-1484, CVE-2004-2061, CVE-2010-1637, CVE-2009-0037.

## CWE-943: Improper Neutralization of Special Elements in Data Query Logic

- Abstraction: Class. Status: Incomplete. Included as the parent of a cited weakness.
- Description: The product generates a query intended to access or manipulate data in a data store such as a database, but it does not neutralize or incorrectly neutralizes special elements that can modify the intended logic of the query.
- Alternate terms: NoSQL Injection, NoSQLi.
- Related weaknesses: ChildOf CWE-74 (Improper Neutralization of Special Elements in Output Used by a Downstream Component) [view 1000, primary].
- Ordinality: Primary.
- Introduced in: Implementation — REALIZATION: This weakness is caused during implementation of an architectural security tactic.
- Consequence: scope Confidentiality, Integrity, Availability, Access Control; impact Bypass Protection Mechanism, Read Application Data, Modify Application Data, Varies by Context.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Observed examples (references only, no descriptions): CVE-2024-50672, CVE-2021-20736, CVE-2020-35666, CVE-2014-2503, CVE-2014-2508.

## CWE-1204: Generation of Weak Initialization Vector (IV)

- Abstraction: Base. Status: Incomplete. Included as the parent of a cited weakness.
- Description: The product uses a cryptographic primitive that uses an Initialization Vector (IV), but the product does not generate IVs that are sufficiently unpredictable or unique according to the expected cryptographic requirements for that primitive.
- Extended description: By design, some cryptographic primitives (such as block ciphers) require that IVs must have certain properties for the uniqueness and/or unpredictability of an IV. Primitives may vary in how important these properties are.
- Background: By design, some cryptographic primitives (such as block ciphers) require that IVs must have certain properties for the uniqueness and/or unpredictability of an IV. Primitives may vary in how important these properties are. If these properties are not maintained, e.g. by a bug in the code, then the cryptography may be weakened or broken by attacking the IVs themselves.
- Related weaknesses: ChildOf CWE-330 (Use of Insufficiently Random Values) [view 1000, primary].
- Ordinality: Primary, Resultant.
- Introduced in: Implementation
- Consequence: scope Confidentiality; impact Read Application Data.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Implementation): Different cipher modes have different requirements for their IVs. When choosing and implementing a mode, it is important to understand those requirements in order to keep security guarantees intact. Generally, it is safest to generate a random IV, since it will be both unpredictable and have a very low chance of being non-unique. IVs do not have to be kept secret, so if generating duplicate IVs is a concern, a list of already-used IVs can be kept and checked against. NIST offers recommendations on generation of IVs for modes of which they have approved. These include options for when random IVs are not practical. For CBC, CFB, and OFB, see [REF-1175]; for GCM, see [REF-1178].
- Observed examples (references only, no descriptions): CVE-2020-1472, CVE-2011-3389, CVE-2001-0161, CVE-2001-0160, CVE-2017-3225, CVE-2016-6485, CVE-2014-5386, CVE-2020-5408, CVE-2017-17704, CVE-2017-11133 and 1 more.

## CWE-1336: Improper Neutralization of Special Elements Used in a Template Engine

- Abstraction: Base. Status: Incomplete. Cited by the reviewed Odyssey knowledge.
- Description: The product uses a template engine to insert or process externally-influenced input, but it does not neutralize or incorrectly neutralizes special elements or syntax that can be interpreted as template expressions or other code directives when processed by the engine.
- Extended description: In some cases, XSS-style attacks can work, which can obscure the root cause if the developer does not closely investigate the root cause of the error. Template engines can be used on the server or client, so both sides could be affected by injection. The mechanisms of attack or the affected technologies might be different, but the mistake is fundamentally the same.
- Alternate terms: Server-Side Template Injection / SSTI; Client-Side Template Injection / CSTI.
- Background: Many web applications use template engines that allow developers to insert externally-influenced values into free text or messages in order to generate a full web page, document, message, etc. Such engines include Twig, Jinja2, Pug, Java Server Pages, FreeMarker, Velocity, ColdFusion, Smarty, and many others - including PHP itself. Some CMS (Content Management Systems) also use templates. Template engines often have their own custom command or expression language.
- Related weaknesses: ChildOf CWE-94 (Improper Control of Generation of Code) [view 1000, primary].
- Ordinality: Primary.
- Introduced in: Architecture and Design — The developer might choose a template engine that makes it easier for programmers to write vulnerable code.
- Introduced in: Implementation — The programmer might not use engine's built-in sandboxes or other capabilities to escape or otherwise prevent template injection from untrusted input.
- Consequence: scope Integrity; impact Execute Unauthorized Code or Commands.
- Detection: Automated Static Analysis (effectiveness: High) — Automated static analysis, commonly referred to as Static Application Security Testing (SAST), can find some instances of this weakness by analyzing source code (or binary/compiled code) without having to execute it. Typically, this is done by building a model of data flow and control flow, then searching for potentially-vulnerable patterns that connect sources (origins of input) with sinks (destinations where the data interacts with external components, a lower layer such as the OS, etc.)
- Mitigation (Architecture and Design): Choose a template engine that offers a sandbox or restricted mode, or at least limits the power of any available expressions, function calls, or commands.
- Mitigation (Implementation): Use the template engine's sandbox or restricted mode, if available.
- Observed examples (references only, no descriptions): CVE-2024-34359, CVE-2017-16783, CVE-2020-9437, CVE-2020-12790, CVE-2021-21244, CVE-2020-4027, CVE-2020-26282, CVE-2020-1961, CVE-2019-19999, CVE-2018-20465.

## CWE-1391: Use of Weak Credentials

- Abstraction: Class. Status: Incomplete. Included as the parent of a cited weakness.
- Description: The product uses weak credentials (such as a default key or hard-coded password) that can be calculated, derived, reused, or guessed by an attacker.
- Related weaknesses: ChildOf CWE-1390 (Weak Authentication) [view 1000, primary].
- Ordinality: Primary, Resultant.
- Introduced in: Requirements
- Introduced in: Architecture and Design — By design, authentication protocols try to ensure that attackers must perform brute force attacks if they do not know the credentials such as a key or password. However, when the architecture or implementation includes the use of default or hard-coded passwords, these credentials are easily predictable or even fixed.
- Introduced in: Installation
- Introduced in: Operation
- Consequence: scope Access Control; impact Bypass Protection Mechanism.
- Mitigation (Architecture and Design Operation › Moderate): When the user changes or sets a password, check the password against a database of already compromised or breached passwords. These passwords are likely to be used in password guessing attacks.
- Observed examples (references only, no descriptions): [REF-1374], CVE-2022-30270, CVE-2022-29965, CVE-2022-30271, CVE-2021-38759, CVE-2021-41192, CVE-2020-8994, CVE-2020-27020, CVE-2020-8632, CVE-2020-5365 and 5 more.

