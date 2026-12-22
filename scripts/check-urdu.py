"""Lists screen texts that have no Urdu translation yet."""
import re, glob, json, sys
src = ''.join(open(f).read() for f in glob.glob('web/src/*.tsx'))
q = r"'((?:[^'\\\n]|\\.)*)'"
out = set()
for pat in [r"\bt\(" + q, r"(?:label|hint|title|text|button|empty|submit)[:=] ?" + q, r'(?:label|hint|title|text|button|empty|submit)="([^"]*)"', r"\[" + q + r", (?:\(|until|<|\[p?\.|'#|p\.|c\.|r\.|l\.|h\.|d\.|human|date|t\(|can|size|i\.|platform|pick|FORMATS)", r"\?\s*" + q + r"\s*:\s*" + q, r"\['[^']*', " + q + r"[,\]]"]:
    for m in re.finditer(pat, src):
        out |= {g for g in m.groups() if g}
for m in re.finditer(r"opts\(\[([^\]]*)\]\)", src): out |= {x.strip(" '").replace('_', ' ').capitalize() for x in m[1].split(',')}
for m in re.finditer(r"(?:PLAN_TYPES|ROLES) = \[([^\]]*)\]", src): out |= {x.strip(" '").replace('_', ' ').capitalize() for x in m[1].split(',')}
srv = ''.join(open(f).read() for f in glob.glob('server/src/**/*.ts', recursive=True))
for pat in [r"title: " + q, r"bad\(" + q, r"new Fail\(\d+, '\w+', " + q]: out |= {m[1] for m in re.finditer(pat, srv)}
have = set(re.findall(r'^\s*"((?:[^"\\]|\\.)*)":', open('web/src/ur.ts').read(), re.M))
skip = lambda s: not re.search(r'[A-Za-z]{2}', s) or re.fullmatch(r'[a-z0-9_./:#?=&%-]+', s) or '/' in s and ' ' not in s
miss = sorted(s for s in out if s not in have and not skip(s))
print('\n'.join(miss)); print(len(miss), 'missing', file=sys.stderr)
