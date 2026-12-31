// 화면에 필요한 데이터만 별도 내보낸다. 기존 전체 데이터 파일도 유지한다.
export function legendaryView(data: any) {
  return { ...data, hourly: data.hourly.slice(-1) };
}

export function researchViews(data: any) {
  const { series, package: forest, bunnyMargin, bunnyDaily, awakeningMargin, awakeningDaily, forestMargin, ...meta } = data;
  const groups = series.filter((row: any) => row.basket);
  const index = { ...meta, series: groups.map((row: any) => ({ id: row.id, label: row.label,
    basket: { members: row.basket.members.map(({ id, name }: any) => ({ id, name })) }, file: `research-series/${row.id}.json` })) };
  return { index, series: groups.map((row: any) => ({ file: `research-series/${row.id}.json`, data: { ...meta, series: row } })),
    package: { ...meta, package: forest, bunnyMargin, bunnyDaily, awakeningMargin, awakeningDaily, forestMargin },
    legendary: { ...meta, series: series.filter((row: any) => !row.basket) } };
}

export function seasonalViews(data: any) {
  const sets = data.sets;
  const byId = new Map<string,any>(sets.map((set: any) => [set.id, set]));
  const memberProfile = (profile: any) => ({ days: profile.days, weeks: profile.weeks,
    boundaries: profile.boundaries.map((b: any) => {
      const valid = b.hourly.filter((row: any) => row.index != null && row.n >= 3).sort((a: any,b: any) => a.index-b.index);
      return { boundary:b.boundary, hourly:valid.length ? [valid[0],valid.at(-1)] : [] };
    }) });
  const index = { asOf:data.asOf, sets:sets.map((set: any,i: number)=>({id:set.id,name:set.name,file:`seasonal-sets/${i}.json`})) };
  const views = sets.map((set: any,i: number)=>{
    const memberIds = new Set<string>([...set.price.members,...set.listings.members].map((m: any)=>m.id));
    memberIds.delete(set.id);
    const members = [...memberIds].flatMap(id=>{
      const child=byId.get(id);
      return child?[{id:child.id,name:child.name,price:memberProfile(child.price),listings:memberProfile(child.listings)}]:[];
    });
    const activity = (data.activity??[]).filter((row: any)=>row.id===set.id);
    const qualityIds = new Set([...memberIds,set.id]);
    return { file:`seasonal-sets/${i}.json`, data:{asOf:data.asOf,sets:[set,...members],activity,
      activityQuality:(data.activityQuality??[]).filter((row: any)=>qualityIds.has(row.item_id))} };
  });
  const legacyProfile = (profile: any) => ({...profile,boundaries:profile.boundaries.map(({weekdayHourly: _weekdayHourly,...row}: any)=>row)});
  const legacy={...data,sets:sets.map((set: any)=>({...set,price:legacyProfile(set.price),listings:legacyProfile(set.listings)}))};
  return {index,views,legacy};
}
