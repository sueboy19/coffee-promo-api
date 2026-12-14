import { lineGiftUrl } from './offerTerms';
import { getTodayTaiwan } from './normalize';

/**
 * HTMLRewriter-based table parser for cpok.tw promotion pages.
 *
 * Strategy:
 * 1. Identify target tables by checking <th> headers for promotion keywords
 * 2. Collect <td> cell text per <tr> row
 * 3. Skip rows wrapped in <s> / <del> (strikethrough = expired)
 * 4. Must consume transformed response body for handlers to fire
 */
export async function parsePromotionTables(response: Response, article?: { reference?: string; purchaseUrls?: Map<string[], string>; channels?: Map<string[], string> }): Promise<string[][]> {
  const rows: string[][] = [];
  let purchaseUrl: string | null = null;
  let currentRow: string[] = [];
  let headerTexts: string[] = [];
  let inTargetTable = false;
  let inStrikethrough = false;
  let rowHadStrikethrough = false;
  let currentCellText = '';
  let tableColumnCount = 0;

  let title = '';
  let paragraph = '';
  let heading = '';
  let channel = '門市直購';
  const rewriter = new HTMLRewriter()
    .on('title', { text(chunk) { title += chunk.text; } })
    .on('h2, h3, h4', {
      element(el) {
        heading = '';
        el.onEndTag(() => {
          if (/寄杯無期限|隨買跨店取/.test(heading)) channel = '全家 APP';
          else if (/行動隨時取/.test(heading)) channel = 'OPENPOINT';
          else if (/限時優惠|菜單/.test(heading)) channel = '門市直購';
        });
      },
      text(chunk) { heading += chunk.text; },
    })
    .on('p', {
      element(el) {
        paragraph = '';
        el.onEndTag(() => {
          if (paragraph.includes('【行動隨時取優惠】')) channel = 'OPENPOINT';
          const update = paragraph.match(/(20\d\d)\/(\d{1,2})\/(\d{1,2})\s*更新/);
          if (article && !article.reference && update) {
            article.reference = [update[1], update[2].padStart(2, '0'), update[3].padStart(2, '0')].join('-');
          }
        });
      },
      text(chunk) { paragraph += chunk.text; },
    })
    .on('table', {
      element() {
        headerTexts = [];
        inTargetTable = false;
        tableColumnCount = 0;
      },
    })
    .on('thead th', {
      element() {},
      text: ({ text }) => {
        headerTexts.push(text.trim());
      },
    })
    .on('thead', {
      element(el) {
        el.onEndTag(() => {
          const headerStr = headerTexts.join('');
          tableColumnCount = headerTexts.length;
          if (
            tableColumnCount >= 3 &&
            (headerStr.includes('優惠') ||
            headerStr.includes('活動') ||
            headerStr.includes('價'))
          ) {
            inTargetTable = true;
          }
        });
      },
    })
    .on('s', {
      element(el) {
        inStrikethrough = true;
        rowHadStrikethrough = true;
        el.onEndTag(() => {
          inStrikethrough = false;
        });
      },
    })
    .on('del', {
      element(el) {
        inStrikethrough = true;
        rowHadStrikethrough = true;
        el.onEndTag(() => {
          inStrikethrough = false;
        });
      },
    })
    .on('tbody tr', {
      element(el) {
        purchaseUrl = null;
        currentRow = [];
        rowHadStrikethrough = false;
        el.onEndTag(() => {
          if (inTargetTable && !rowHadStrikethrough && currentRow.length >= 2) {
            rows.push(currentRow);
            article?.channels?.set(currentRow, channel);
            if (purchaseUrl) article?.purchaseUrls?.set(currentRow, purchaseUrl);
          }
          currentRow = [];
        });
      },
    })
    .on('tbody tr td a[href]', {
      element(el) {
        purchaseUrl ??= lineGiftUrl(el.getAttribute('href'));
      },
    })
    .on('td', {
      element(el) {
        currentCellText = '';
        el.onEndTag(() => {
          const cleaned = currentCellText
            .replace(/👉前往購買/g, '')
            .replace(/查詢限定門市/g, '')
            .trim();
          currentRow.push(cleaned);
        });
      },
      text: ({ text }) => {
        currentCellText += text;
      },
    });

  await rewriter.transform(response).text();
  if (article && !article.reference) {
    const today = getTodayTaiwan();
    const year = title.match(/20\d{2}/)?.[0];
    article.reference = year && year < today.slice(0, 4) ? year + '-12-31' : today;
  }
  return rows;
}
