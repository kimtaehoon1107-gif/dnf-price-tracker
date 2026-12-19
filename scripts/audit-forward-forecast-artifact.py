"""Audit the already-issued v1 forecast evaluation artifact without changing its ledger."""
import argparse
import hashlib
import json
import random
import statistics as st
import zipfile
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path


def error(row, model):
    return abs(row['values'][model] / row['actual'] - 1) * 100


def group(rows, key):
    result = defaultdict(list)
    for row in rows:
        result[row[key]].append(row)
    return result


def percentile(values, q):
    values = sorted(values)
    at = (len(values) - 1) * q
    low = int(at)
    return values[low] + (values[min(low + 1, len(values) - 1)] - values[low]) * (at - low)


def block_range(rows, model):
    by_day = group(rows, 'target')
    start = date.fromisoformat(min(by_day))
    span = (date.fromisoformat(max(by_day)) - start).days + 1
    daily = []
    for i in range(span):
        day_rows = by_day[(start + timedelta(days=i)).isoformat()]
        daily.append((sum(error(r, model) - error(r, 'last') for r in day_rows), len(day_rows)))
    rng = random.Random(20261219)
    samples = []
    for _ in range(2000):
        total, count = 0, 0
        for offset in range(0, span, 7):
            first = rng.randrange(span)
            for j in range(min(7, span - offset)):
                value, n = daily[(first + j) % span]
                total += value
                count += n
        if count:
            samples.append(total / count)
    return {'delta': st.mean(error(r, model) - error(r, 'last') for r in rows),
            'low': percentile(samples, .025), 'high': percentile(samples, .975), 'rounds': len(samples), 'calendarDays': span}


def summarize(rows, models):
    items, targets = group(rows, 'id'), group(rows, 'target')
    scores = {}
    for model in models:
        item_scores = [st.mean(error(r, model) for r in cases) for cases in items.values()]
        scores[model] = {'mape': st.mean(error(r, model) for r in rows), 'itemMape': st.mean(item_scores),
                         'itemWins': sum(m < st.mean(error(r, 'last') for r in cases) - 1e-9 for m, cases in zip(item_scores, items.values())),
                         'dateWins': sum(st.mean(error(r, model) for r in cases) < st.mean(error(r, 'last') for r in cases) - 1e-9 for cases in targets.values()),
                         'rangeVsLast': block_range(rows, model)}
    return {'count': len(rows), 'items': len(items), 'dates': len(targets), 'originFrom': min(r['origin'] for r in rows),
            'originThrough': max(r['origin'] for r in rows), 'targetFrom': min(targets), 'targetThrough': max(targets), 'scores': scores}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('artifact', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    with zipfile.ZipFile(args.artifact) as archive:
        raw = archive.read('evaluation.json')
    data = json.loads(raw)
    assert data['version'] == 'daily-vwap-20261006-v1'
    models = [s['model'] for s in data['scores'] if s['h'] == 1]
    identity = set()
    for row in data['rows']:
        key = row['h'], row['origin'], row['id'], row['target']
        assert key not in identity
        identity.add(key)
        assert (date.fromisoformat(row['target']) - date.fromisoformat(row['origin'])).days == row['h']
        assert row['actual'] > 0 and set(row['values']) == set(models)
        assert all(v > 0 for v in row['values'].values())
    result = {'archiveSha256': hashlib.sha256(args.artifact.read_bytes()).hexdigest(),
              'evaluationSha256': hashlib.sha256(raw).hexdigest(), 'version': data['version'],
              'generatedAt': data['generatedAt'], 'issuedDays': data['issuedDays'],
              'pending': len(data['pending']), 'excluded': len(data['excluded']), 'recentOriginFrom': '2026-11-21', 'horizons': []}
    for h in (1, 3, 7):
        rows = [row for row in data['rows'] if row['h'] == h]
        full = summarize(rows, models)
        for stored in [s for s in data['scores'] if s['h'] == h]:
            assert stored['count'] == full['count'] and stored['items'] == full['items'] and stored['dates'] == full['dates']
            for field in ('mape', 'itemMape'):
                assert abs(stored[field] - full['scores'][stored['model']][field]) < 1e-9
        recent = summarize([r for r in rows if r['origin'] >= result['recentOriginFrom']], models)
        result['horizons'].append({'h': h, 'full': full, 'recent': recent})
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
