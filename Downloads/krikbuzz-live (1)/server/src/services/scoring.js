const buckets=['0-5','6-10','11+'];
export function scorePrediction(predicted,actual){const d=Math.abs(buckets.indexOf(predicted)-(actual<=5?0:actual<=10?1:2));return d===0?10:d===1?3:0;}
