// 공식 일괄 삭제만 등록한다. 판매 종료·일시 무매물은 거래 종료가 아니다.
// 같은 이름으로 새 ID가 나와도 이전 시즌에 포함하지 않는다.
const golgo = {
  label: '2026 시즌',
  endsAt: '2026-12-24T06:00:00+09:00',
  notice: 'https://df.nexon.com/community/news/seriashop/597?category=2',
};

// 개별 시세 9종 외에 전수 순위에서만 조회하는 +4, +13~15도 같은 삭제 대상이다.
const seasons = new Map([
  '710fcee09647480e4c7135c31bbb6c8c', '2fa4e7695e0525198410238b68145800', // +3, +4
  '26577a7e1b708fb3db9ac397b6eb896d', '95bc0be4f7a2a017e5ff63197ef5ad25', // +5, +6
  'bfc7bb0aefe4d0c432ebf77836e68e3c', '61d639279dcf23950ce989ffac8caf63', // +7, +8
  '4e15b97c37dc8d1ded9e0c88ce08a748', '4a737b2ae337a57260ca4663ce6a9bb0', // +9, +10
  'fac4ce61d490d3a006025c797abb5950', 'bb5a6aeb6b44bbdce835679bef4335b5', // +11, +12
  '11d0b1a407504b0630994dbd8a7624b9', 'e5c69798cc6d907aa13490e2f67404f6', // +13, +14
  '4668f8e4575264eaf7c0d83605cc9812', // +15
].map(id => [id, golgo] as const));

export function endedSeasons(asOf: string | number) {
  const at = typeof asOf === 'number' ? asOf : Date.parse(asOf);
  if (!Number.isFinite(at)) throw new Error('시즌 판정 시각 오류');
  return new Map([...seasons].filter(([, s]) => at >= Date.parse(s.endsAt)));
}
