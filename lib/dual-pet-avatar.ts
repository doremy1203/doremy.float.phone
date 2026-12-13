"use client";

export type PetAppearance = {
  body: "soft" | "round" | "slim";
  hair: "crew" | "micro-fringe" | "comma" | "textured-crop" | "american-spike" | "side-part" | "curtain" | "wolf" | "long" | "wavy-long" | "curly" | "bob" | "short-bob" | "twin" | "high-ponytail" | "low-ponytail" | "bun" | "braids" | "hime";
  hairColor: string;
  skinColor: string;
  eye: "round" | "almond" | "cat" | "droopy" | "phoenix" | "sleepy" | "sparkle" | "smile";
  eyeColor: string;
  brow: "soft" | "straight" | "sharp" | "arched" | "drooped";
  top: "tee" | "hoodie" | "shirt" | "sweater" | "dress" | "suit" | "jacket" | "uniform" | "sports" | "cardigan" | "vest";
  topColor: string;
  bottom: "pants" | "shorts" | "skirt" | "wide-pants" | "jeans";
  bottomColor: string;
  shoes: "sneakers" | "boots" | "maryjane" | "loafers";
  shoeColor: string;
  accessory: "none" | "glasses" | "hairpin" | "cap" | "headphones" | "earrings" | "ribbon";
};
export const DEFAULT_PET_APPEARANCE: PetAppearance = {
  body: "soft", hair: "micro-fringe", hairColor: "#49352f", skinColor: "#f7c9ad",
  eye: "round", eyeColor: "#493b38", brow: "soft", top: "hoodie", topColor: "#a9b8d9",
  bottom: "pants", bottomColor: "#596783", shoes: "sneakers", shoeColor: "#f5eee5", accessory: "none",
};
export const PET_OPTIONS = {
  body: [["soft","软萌"],["round","圆乎乎"],["slim","纤细"]],
  hair: [
    ["crew","寸头"],["micro-fringe","微分碎盖"],["comma","逗号刘海"],["textured-crop","纹理短碎发"],
    ["american-spike","美式前刺"],["side-part","侧背油头"],["curtain","中分/文艺中分"],["wolf","狼尾"],
    ["long","自然长直发"],["wavy-long","大波浪披发"],["curly","羊毛卷/蓬松卷"],["bob","齐肩短发"],
    ["short-bob","耳下短发"],["twin","双马尾"],["high-ponytail","高马尾"],["low-ponytail","低马尾"],
    ["bun","丸子头"],["braids","双辫子"],["hime","姬发式"]
  ],
  eye: [["round","圆眼"],["almond","杏眼"],["cat","猫眼"],["droopy","下垂眼"],["phoenix","丹凤眼"],["sleepy","半睁慵懒眼"],["sparkle","星星眼"],["smile","笑眼"]],
  brow: [["soft","自然弯眉"],["straight","平直眉"],["sharp","剑眉"],["arched","挑眉"],["drooped","八字/下垂眉"]],
  top: [["tee","T恤"],["hoodie","连帽卫衣"],["shirt","衬衫"],["sweater","针织衫"],["dress","连衣裙"],["suit","正式西装"],["jacket","休闲夹克"],["uniform","制服/学院风"],["sports","运动服"],["cardigan","针织开衫"],["vest","马甲叠穿"]],
  bottom: [["pants","长裤"],["shorts","短裤"],["skirt","半身裙"],["wide-pants","阔腿裤"],["jeans","牛仔裤"]],
  shoes: [["sneakers","运动鞋"],["boots","短靴"],["maryjane","玛丽珍鞋"],["loafers","乐福鞋"]],
  accessory: [["none","无"],["glasses","眼镜"],["hairpin","发夹"],["cap","帽子"],["headphones","耳机"],["earrings","耳饰"],["ribbon","蝴蝶结"]],
} as const;
export const PET_PALETTE = ["#49352f","#2f3548","#b66b55","#e7a7b7","#d9b56c","#a9b8d9","#8da88b","#f2eee7","#8b78a8","#cf765f","#6e9aa0","#343434","#f4c7a1","#c58a68","#f2d6df","#9d6f59","#d6d0c8","#7785a6","#b8c9a2","#d7b4ed"];
