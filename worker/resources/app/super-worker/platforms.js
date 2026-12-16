const APIS_PLATFORMS=Object.freeze({
 web:{label:'通用网站',domains:[],startURL:'',locale:'',timezone:''},
 facebook:{label:'Facebook',domains:['facebook.com'],startURL:'https://www.facebook.com/login/',locale:'',timezone:''},
 instagram:{label:'Instagram',domains:['instagram.com'],startURL:'https://www.instagram.com/',locale:'',timezone:''},
 douyin:{label:'抖音',domains:['douyin.com'],startURL:'https://creator.douyin.com/creator-micro/home',locale:'',timezone:''},
 xiaohongshu:{label:'小红书',domains:['xiaohongshu.com'],startURL:'https://www.xiaohongshu.com/',locale:'',timezone:''},
 tiktok:{label:'TikTok',domains:['tiktok.com'],startURL:'https://www.tiktok.com/tiktokstudio',locale:'',timezone:''}
});
if(typeof module!=='undefined')module.exports=APIS_PLATFORMS;
