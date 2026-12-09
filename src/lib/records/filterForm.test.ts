import { describe, expect, it } from 'vitest';
import {
  activePanelFilters,
  clearPanelHref,
  hrefWith,
  keptParams,
  PANEL_PARAMS,
  SEARCH_PARAMS,
} from './filterForm';
import { parseRecordListQuery } from './listQuery';

const url = (qs: string) => new URL(`http://localhost/data?${qs}`);

describe('keptParams', () => {
  it('keeps everything but the owned params, the page and the hand-off notice', () => {
    const kept = keptParams(
      url('q=x&page=3&handedTo=u1&view=grid&type=a&type=b&sum.min=1&period=today'),
      PANEL_PARAMS,
    );
    expect(kept).toEqual([
      ['q', 'x'],
      ['view', 'grid'],
      ['period', 'today'],
    ]);
  });

  it('lets the search box keep the panel filters and drop only q', () => {
    const kept = keptParams(url('q=old&type=a&f.note=n&basis=createdAt'), SEARCH_PARAMS);
    expect(kept).toEqual([
      ['type', 'a'],
      ['f.note', 'n'],
      ['basis', 'createdAt'],
    ]);
  });
});

describe('hrefWith', () => {
  it('sets, removes and resets paging', () => {
    expect(hrefWith(url('page=4&period=past&q=a'), { period: 'today', q: null })).toBe(
      '/data?period=today',
    );
  });

  it('treats the empty string as removal', () => {
    expect(hrefWith(url('basis=createdAt'), { basis: '' })).toBe('/data');
  });
});

describe('clearPanelHref', () => {
  it('drops every panel filter but keeps search, period and view', () => {
    expect(
      clearPanelHref(
        url(
          'q=a&period=year&view=grid&id=r1&type=t1&type=t2&project=p&creator=u&f.title=x&hours=2',
        ),
      ),
    ).toBe('/data?q=a&period=year&view=grid');
  });
});

describe('activePanelFilters', () => {
  it('counts each panel criterion once; a single type is the tab, not a panel filter', () => {
    expect(activePanelFilters(parseRecordListQuery(url('type=t1')))).toBe(0);
    expect(
      activePanelFilters(
        parseRecordListQuery(
          url(
            'type=t1&type=t2&project=p1&project=p2&id=r&creator=u&assignee=v&f.note=a&f.title=b&sum.min=1&total=3',
          ),
        ),
      ),
    ).toBe(9);
  });

  it('ignores search, period and basis', () => {
    expect(activePanelFilters(parseRecordListQuery(url('q=a&period=past&basis=createdAt')))).toBe(
      0,
    );
  });
});
