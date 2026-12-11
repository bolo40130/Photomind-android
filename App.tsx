import React, { useEffect, useRef, useState } from "react";
import {
  View, Text, StyleSheet, ScrollView, Pressable, StatusBar,
  Image, Modal, Alert, Switch, Animated, PanResponder, ActivityIndicator, Linking
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import {
  Images, Copy, Sparkles, Layers3, ScanSearch, Settings2, ChevronRight, Film,
  ShieldCheck, CircleHelp, ArrowUpRight, CheckCircle2, ScanLine
} from "lucide-react-native";
import { colors as c } from "./src/theme";
import { usePhotoLibrary } from "./src/usePhotoLibrary";
import { useVideoLibrary } from "./src/useVideoLibrary";
import { getVideoThumbnail, isSystemTrashAvailable, moveAssetsToTrash, moveVideoAssetsToTrash, openVideoExternally, resolveTrashMediaUris } from "./modules/photo-features/src";
import { createPendingTrashOperation, completePendingTrashOperation, clearPendingTrashOperation, getMediaUrisByIds, getAppSetting, setAppSetting, type VideoDuplicateGroup } from "./src/photoDatabase";
import type { BurstCandidateGroup, MetadataCandidateGroup, MetadataCandidatePhoto } from "./src/photoDatabase";
import type { PerceptualCandidateGroup } from "./src/perceptualGroups";

type Tab = "首页" | "重复照片" | "相似照片" | "重复视频" | "设置";

function Header({title, subtitle}: {title:string; subtitle:string}) {
  return <View style={styles.header}>
    <View>
      <Text style={styles.eyebrow}>PHOTOMIND · 本地智能相册</Text>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.subtitle}>{subtitle}</Text>
    </View>
    <View style={styles.avatar}><Sparkles size={21} color={c.brand}/></View>
  </View>;
}


function Metric({icon, value, label, tint}: {icon:React.ReactNode;value:string;label:string;tint:string}) {
  return <View style={styles.metric}>
    <View style={[styles.metricIcon,{backgroundColor:tint}]}>{icon}</View>
    <Text style={styles.metricValue}>{value}</Text>
    <Text style={styles.metricLabel}>{label}</Text>
  </View>;
}

function ActionCard({icon,title,desc,count,color,onPress}: {icon:React.ReactNode;title:string;desc:string;count:string;color:string;onPress:()=>void}) {
  return <Pressable onPress={onPress} style={({pressed})=>[styles.actionCard,pressed&&{opacity:.82}]}>
    <View style={[styles.actionIcon,{backgroundColor:color}]}>{icon}</View>
    <View style={{flex:1}}>
      <Text style={styles.actionTitle}>{title}</Text>
      <Text style={styles.actionDesc}>{desc}</Text>
    </View>
    <View style={styles.actionRight}>
      <Text style={styles.actionCount}>{count}</Text>
      <ChevronRight size={18} color={c.muted}/>
    </View>
  </Pressable>;
}

function PhotoScanControl({photoCount,scanComplete,scanning,hashing,scannedCount,hashingCount,error,permission,onScan,onCancel}:{photoCount:number|null;scanComplete:boolean;scanning:boolean;hashing:boolean;scannedCount:number;hashingCount:number;error:string|null;permission:string;onScan:()=>void;onCancel:()=>void}) {
  const active = scanning || hashing;
  const status = hashing
    ? `正在校验重复候选 · 已处理 ${hashingCount} 张`
    : scanning
      ? `正在读取照片 · ${scannedCount} / ${photoCount ?? "…"} 张`
      : photoCount === null ? "尚未扫描照片" : scanComplete ? `最近一次扫描完成 · 已读取 ${photoCount} 张照片` : "上次扫描尚未完成，可重新扫描";
  return <View style={styles.visualAnalysisCard}>
    <View style={styles.visualAnalysisCopy}>
      <View style={styles.candidateIntroIcon}><Images size={20} color={c.brand}/></View>
      <View style={{flex:1}}>
        <Text style={styles.candidateIntroTitle}>照片扫描状态</Text>
        <Text style={styles.candidateIntroDesc}>{status}</Text>
      </View>
    </View>
    <Pressable onPress={active?onCancel:onScan} style={styles.visualActionButton}>
      <Text style={styles.visualActionText}>{active?(hashing?"停止校验":"停止扫描"):photoCount===null?"开始扫描照片":"重新扫描照片"}</Text>
    </Pressable>
    {permission==="limited"?<Text style={styles.candidateFoot}>当前为部分照片访问权限，结果仅包含你授权的照片。</Text>:null}
    {error?<Text style={styles.errorNote}>{error}</Text>:null}
  </View>;
}

function Home({navigate, photoCount, videoCount, videoDuplicateGroupCount, photos, scanning, videoScanning, scannedCount, candidateGroupCount, exactDuplicateGroupCount, similarityGroupCount, hashing, hashingCount, error, permission, showRecentPhotos, onScan, onCancel, onScanVideos}:{navigate:(tab:Tab)=>void;photoCount:number|null;videoCount:number|null;videoDuplicateGroupCount:number;photos:{id:string;uri:string;filename:string}[];scanning:boolean;videoScanning:boolean;scannedCount:number;candidateGroupCount:number;exactDuplicateGroupCount:number;similarityGroupCount:number;hashing:boolean;hashingCount:number;error:string|null;permission:string;showRecentPhotos:boolean;onScan:()=>void;onCancel:()=>void;onScanVideos:()=>void}) {
  return <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
    <Header title="整理你的相册" subtitle="让珍贵回忆更清晰、更有序"/>
    <LinearGradient colors={["#5369E8","#7586F3","#9AA6FA"]} style={styles.hero}>
      <View style={styles.heroTop}>
        <View style={styles.heroTag}><ShieldCheck size={13} color="#E8ECFF"/><Text style={styles.heroTagText}>完全在本机处理</Text></View>
        <ScanLine size={22} color="#FFFFFF" opacity={0.9}/>
      </View>
      <Text style={styles.heroTitle}>你的照片，只属于你</Text>
      <Text style={styles.heroDesc}>无需上传云端，在手机本地发现重复与相似照片。</Text>
      <View style={styles.heroBottom}>
        <View><Text style={styles.heroSmall}>上次扫描</Text><Text style={styles.heroTime}>{hashing?`正在校验候选照片 · ${hashingCount} 张`:scanning?`正在读取 ${scannedCount} / ${photoCount ?? "…"} 张`:photoCount===null?"尚未扫描":`已读取 ${photoCount} 张照片`}</Text></View>
        <Pressable style={styles.scanButton} onPress={(scanning||hashing)?onCancel:onScan}>
          <Text style={styles.scanButtonText}>{(scanning||hashing)?(hashing?"停止校验":"停止扫描"):"开始扫描"}</Text>{(scanning||hashing)?<Text style={styles.scanButtonText}>×</Text>:<ArrowUpRight size={16} color={c.brand}/>}
        </Pressable>
      </View>
      {scanning?<View style={styles.progressTrack}><View style={[styles.progressFill,{width:`${photoCount&&photoCount>0?Math.min(scannedCount/photoCount,1)*100:0}%`} ]}/></View>:null}
      <View style={styles.heroOrbOne}/><View style={styles.heroOrbTwo}/>
    </LinearGradient>
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionTitle}>相册概览</Text>
      <Text style={styles.sectionHint}>扫描后更新</Text>
    </View>
    <View style={styles.metricsCard}>
      <Metric icon={<Images size={19} color={c.brand}/>} value={photoCount===null?"—":String(photoCount)} label="照片数量" tint={c.brandSoft}/>
      <View style={styles.metricDivider}/>
      <Metric icon={<Film size={19} color={c.mintInk}/>} value={videoCount===null?"—":String(videoCount)} label="视频数量" tint={c.mint}/>
      <View style={styles.metricDivider}/>
      <Metric icon={<Copy size={19} color={c.amberInk}/>} value={String(exactDuplicateGroupCount+videoDuplicateGroupCount)} label="已确认重复组" tint={c.amber}/>
    </View>
    <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>智能整理</Text><Text style={styles.sectionHint}>安全 · 手动确认</Text></View>
    <ActionCard icon={<Copy size={21} color={c.brand}/>} title="重复照片" desc="通过 SHA-256 找出内容完全相同的照片" count={exactDuplicateGroupCount>0?`${exactDuplicateGroupCount}组已确认`:candidateGroupCount>0?`${candidateGroupCount}组待校验`:"待扫描"} color={c.brandSoft} onPress={()=>{navigate("重复照片");if(photoCount===null&&!scanning)onScan();}}/>
    <ActionCard icon={<Sparkles size={21} color={c.brand}/>} title="相似照片" desc="手动寻找画面接近、细节略有差异的图片" count={similarityGroupCount>0?`${similarityGroupCount}组建议`:"手动分析"} color={c.brandSoft} onPress={()=>navigate("相似照片")}/>
    <ActionCard icon={<Film size={21} color={c.brand}/>} title="重复视频" desc="找出内容完全相同的视频文件" count={videoDuplicateGroupCount>0?`${videoDuplicateGroupCount}组已确认`:videoCount===null?"待扫描":`${videoCount} 个视频`} color={c.brandSoft} onPress={()=>{navigate("重复视频");if(videoCount===null&&!videoScanning)onScanVideos();}}/>
    <View style={styles.privacyNote}><ShieldCheck size={17} color={c.mintInk}/><Text style={styles.privacyText}>照片分析在设备本地进行。PhotoMind 不会自动删除任何照片。</Text></View>
    {permission==="limited"?<Text style={styles.permissionNote}>当前为部分照片访问权限，扫描结果仅包含你授权的照片。可在系统设置中扩大访问范围。</Text>:null}
    {error?<Text style={styles.errorNote}>{error}</Text>:null}
    {showRecentPhotos?(photos.length>0?<><View style={styles.sectionHeading}><Text style={styles.sectionTitle}>最近照片</Text><Text style={styles.sectionHint}>本机相册预览</Text></View><View style={styles.photoGrid}>{photos.slice(0,6).map(p=><Image key={p.id} source={{uri:p.uri}} style={styles.photoThumb}/>)}</View></>:<Text style={styles.demoNote}>授权后将在这里显示真实相册内容。</Text>):null}
  </ScrollView>;
}

function formatBytes(bytes:number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatBurstDuration(startTime:number,endTime:number) {
  const elapsed = Math.max(0,endTime-startTime);
  return (startTime > 100_000_000_000 ? elapsed / 1000 : elapsed).toFixed(1);
}


function ZoomableImage({uri,style}:{uri:string;style?:any}) {
  const scale = useRef(new Animated.Value(1)).current;
  const translateX = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(0)).current;
  const scaleValue = useRef(1);
  const panStart = useRef({x:0,y:0});
  const panOffset = useRef({x:0,y:0});
  const pinchStart = useRef({distance:0,scale:1});
  const [loaded,setLoaded] = useState(false);
  const [failed,setFailed] = useState(false);

  const reset = () => {
    scaleValue.current = 1;
    scale.setValue(1);
    panOffset.current = {x:0,y:0};
    translateX.setValue(0);
    translateY.setValue(0);
  };
  const changeScale = (factor:number) => {
    const next = Math.max(1,Math.min(5,scaleValue.current*factor));
    scaleValue.current = next;
    scale.setValue(next);
    if (next === 1) {
      translateX.setValue(0);
      translateY.setValue(0);
    }
  };
  const distanceBetween = (touches:any[]) => {
    if (touches.length < 2) return 0;
    const dx = touches[0].pageX - touches[1].pageX;
    const dy = touches[0].pageY - touches[1].pageY;
    return Math.sqrt(dx*dx+dy*dy);
  };
  const responder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: (event) => event.nativeEvent.touches.length > 1 || scaleValue.current > 1.01,
    onMoveShouldSetPanResponder: (event,gesture) =>
      event.nativeEvent.touches.length > 1 ||
      (scaleValue.current > 1.01 && (Math.abs(gesture.dx)>2 || Math.abs(gesture.dy)>2)),
    onPanResponderGrant: (event) => {
      const touches = event.nativeEvent.touches;
      if (touches.length > 1) {
        pinchStart.current = {distance:distanceBetween(touches),scale:scaleValue.current};
      } else {
        panStart.current = {...panOffset.current};
      }
    },
    onPanResponderMove: (event,gesture) => {
      const touches = event.nativeEvent.touches;
      if (touches.length > 1) {
        const currentDistance = distanceBetween(touches);
        if (pinchStart.current.distance > 0) {
          const next = Math.max(1,Math.min(5,pinchStart.current.scale*currentDistance/pinchStart.current.distance));
          scaleValue.current = next;
          scale.setValue(next);
        }
      } else if (scaleValue.current > 1.01) {
        panOffset.current = {x:panStart.current.x + gesture.dx,y:panStart.current.y + gesture.dy};
        translateX.setValue(panOffset.current.x);
        translateY.setValue(panOffset.current.y);
      }
    },
    onPanResponderRelease: () => {
      if (scaleValue.current <= 1.01) reset();
    },
    onPanResponderTerminate: () => {
      if (scaleValue.current <= 1.01) reset();
    },
    onPanResponderTerminationRequest: () => false
  })).current;

  return <View style={[styles.zoomContainer,style]}>
    <View style={styles.zoomViewport} {...responder.panHandlers}>
      {!loaded && !failed ? <ActivityIndicator size="large" color="#FFFFFF"/> : null}
      {failed ? <Text style={styles.zoomError}>图片暂时无法加载，请返回后重试。</Text> : <Animated.Image
        source={{uri}}
        resizeMode="contain"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        style={[styles.zoomImage,{transform:[{translateX},{translateY},{scale}]}]}
      />}
    </View>
    <View style={styles.zoomControls}>
      <Pressable onPress={()=>changeScale(1/1.35)} style={styles.zoomControl}><Text style={styles.zoomControlText}>−</Text></Pressable>
      <Pressable onPress={reset} style={styles.zoomReset}><Text style={styles.zoomControlText}>适应屏幕</Text></Pressable>
      <Pressable onPress={()=>changeScale(1.35)} style={styles.zoomControl}><Text style={styles.zoomControlText}>＋</Text></Pressable>
    </View>
    <Text style={styles.zoomHint}>双指缩放或使用按钮放大 · 放大后可拖动查看细节</Text>
  </View>;
}

function BurstPage({groups, similarityGroups, visualAnalyzing, visualProgress, visualError, photoCount, scanComplete, scanning, hashing, scannedCount, hashingCount, scanError, permission, selectedIds, onToggleSelected, onConfirmTrash, onScan, onCancelScan, onAnalyze, onCancelAnalyze, onLoadMore}:{groups:BurstCandidateGroup[];similarityGroups:PerceptualCandidateGroup[];visualAnalyzing:boolean;visualProgress:number;visualError:string|null;photoCount:number|null;scanComplete:boolean;scanning:boolean;hashing:boolean;scannedCount:number;hashingCount:number;scanError:string|null;permission:string;selectedIds:string[];onToggleSelected:(id:string)=>void;onConfirmTrash:()=>void;onScan:()=>void;onCancelScan:()=>void;onAnalyze:()=>void;onCancelAnalyze:()=>void;onLoadMore:(groupKey:string)=>Promise<void>}) {
  const [selectedPhoto, setSelectedPhoto] = useState<MetadataCandidatePhoto | null>(null);
  const [compareGroupKey, setCompareGroupKey] = useState<string | null>(null);
  const [comparePairIndex, setComparePairIndex] = useState(0);
  const compareGroup = similarityGroups.find((group) => group.key === compareGroupKey) ?? null;
  const [loadingMoreKey, setLoadingMoreKey] = useState<string | null>(null);
  return <ScrollView contentContainerStyle={styles.content}>
    <Header title="相似照片" subtitle="手动分析画面接近的照片，预览后再决定"/>
    <PhotoScanControl photoCount={photoCount} scanComplete={scanComplete} scanning={scanning} hashing={hashing} scannedCount={scannedCount} hashingCount={hashingCount} error={scanError} permission={permission} onScan={onScan} onCancel={onCancelScan}/>
    <View style={styles.visualAnalysisCard}>
      <View style={styles.visualAnalysisCopy}>
        <View style={styles.candidateIntroIcon}><Sparkles size={20} color={c.brand}/></View>
        <View style={{flex:1}}>
          <Text style={styles.candidateIntroTitle}>本地视觉相似分析</Text>
          <Text style={styles.candidateIntroDesc}>{visualAnalyzing?"正在生成视觉特征 · 已处理 "+visualProgress+" 张":"计算缩小图像的感知特征，寻找画面相近的照片。只在本机运行。"}</Text>
        </View>
      </View>
      <Pressable onPress={visualAnalyzing?onCancelAnalyze:onAnalyze} style={styles.visualActionButton}>
        <Text style={styles.visualActionText}>{visualAnalyzing?"停止分析":similarityGroups.length>0?"重新整理相似结果":"开始视觉分析"}</Text>
      </Pressable>
      {visualError?<Text style={styles.errorNote}>{visualError}</Text>:null}
    </View>
    {selectedIds.length>0 ? <View style={styles.selectionBar}>
      <View style={{flex:1}}>
        <Text style={styles.selectionTitle}>已标记 {selectedIds.length} 张待删除照片</Text>
        <Text style={styles.selectionHint}>相似结果仅供参考，删除前还需你确认并通过 Android 系统确认</Text>
      </View>
      <Pressable onPress={onConfirmTrash} disabled={scanning||hashing||visualAnalyzing} style={[styles.trashSelectionButton,(scanning||hashing||visualAnalyzing)&&{opacity:0.45}]}><Text style={styles.trashSelectionText}>检查并移入回收站</Text></Pressable>
      <Pressable onPress={()=>selectedIds.forEach(onToggleSelected)} style={styles.clearSelection}><Text style={styles.clearSelectionText}>清空</Text></Pressable>
    </View> : null}
    {(groups.length>0 || similarityGroups.length>0)?<>
      {groups.length>0?<View style={styles.candidateIntro}>
        <View style={styles.candidateIntroIcon}><Layers3 size={20} color={c.mintInk}/></View>
        <View style={{flex:1}}>
          <Text style={styles.candidateIntroTitle}>发现 {groups.length} 组连拍候选</Text>
          <Text style={styles.candidateIntroDesc}>根据拍摄时间间隔和像素尺寸筛选，尚未进行视觉相似度判断。</Text>
        </View>
      </View>:null}
      {similarityGroups.map((group)=><View key={group.key} style={styles.candidateCard}>
        <View style={styles.candidateHeader}>
          <View style={{flex:1}}>
            <Text style={styles.candidateTitle}>{group.totalCount} 张视觉相似候选</Text>
            <Text style={styles.candidateMeta}>感知哈希 · 与组内首张最大距离 {group.maxRepresentativeDistance} / 64</Text>
          </View>
          <View style={styles.confirmedPill}><Text style={styles.confirmedPillText}>相似建议</Text></View>
        </View>
        {group.photos.length >= 2 ? <Pressable onPress={() => {setCompareGroupKey(group.key);setComparePairIndex(0);}} style={styles.compareButton}><Text style={styles.compareButtonText}>开始逐组对比 · 人工决定保留哪张</Text></Pressable> : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.candidatePhotos}>
          {group.photos.map((photo)=><View key={photo.id} style={styles.selectablePhoto}>
            <Pressable onPress={()=>setSelectedPhoto(photo)}><Image source={{uri:photo.uri}} style={styles.candidateThumb}/></Pressable>
          </View>)}
        </ScrollView>
        <Text style={styles.candidateFoot}>视觉相似候选 · 不是完全重复结论，请逐张检查；已加载 {group.photos.length} / {group.totalCount} 张</Text>
        {group.photos.length < group.totalCount ? <Pressable
          disabled={loadingMoreKey === group.key}
          onPress={async () => {
            setLoadingMoreKey(group.key);
            try {
              await onLoadMore(group.key);
            } catch {
              Alert.alert("暂时无法加载", "读取更多照片失败，请稍后重试。");
            } finally {
              setLoadingMoreKey(null);
            }
          }}
          style={[styles.visualActionButton, loadingMoreKey === group.key && {opacity:0.55}]}
        >
          <Text style={styles.visualActionText}>{loadingMoreKey === group.key ? "正在加载…" : `加载更多（剩余 ${group.totalCount - group.photos.length} 张）`}</Text>
        </Pressable> : null}
      </View>)}
      {groups.map((group)=><View key={group.key} style={styles.candidateCard}>
        <View style={styles.candidateHeader}>
          <View style={{flex:1}}>
            <Text style={styles.candidateTitle}>{group.totalCount} 张连续拍摄候选</Text>
            <Text style={styles.candidateMeta}>{group.width} × {group.height} · {formatBurstDuration(group.startTime,group.endTime)} 秒内</Text>
          </View>
          <View style={styles.pendingPill}><Text style={styles.pendingPillText}>时间线索</Text></View>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.candidatePhotos}>
          {group.photos.map((photo)=><View key={photo.id} style={styles.selectablePhoto}>
            <Pressable onPress={()=>setSelectedPhoto(photo)}><Image source={{uri:photo.uri}} style={styles.candidateThumb}/></Pressable>
          </View>)}
        </ScrollView>
        <Text style={styles.candidateFoot}>连拍候选 · 不代表画面内容相似或可互相替代；已加载 {group.photos.length} / {group.totalCount} 张</Text>
        {group.photos.length < group.totalCount ? <Pressable
          disabled={loadingMoreKey === group.key}
          onPress={async () => {
            setLoadingMoreKey(group.key);
            try {
              await onLoadMore(group.key);
            } catch {
              Alert.alert("暂时无法加载", "读取更多照片失败，请稍后重试。");
            } finally {
              setLoadingMoreKey(null);
            }
          }}
          style={[styles.visualActionButton, loadingMoreKey === group.key && {opacity:0.55}]}
        >
          <Text style={styles.visualActionText}>{loadingMoreKey === group.key ? "正在加载…" : `加载更多（剩余 ${group.totalCount - group.photos.length} 张）`}</Text>
        </Pressable> : null}
      </View>)}
      <Pressable onPress={onScan} style={styles.rescanButton}><ScanLine size={17} color={c.brand}/><Text style={styles.rescanText}>重新扫描相册</Text></Pressable>
    </>:<>
      <View style={styles.emptyPanel}>
        <View style={styles.emptyArt}><ScanSearch size={42} color={c.brand}/><View style={styles.emptySpark}><Sparkles size={17} color="#A37AD0"/></View></View>
        <Text style={styles.emptyTitle}>还没有整理候选</Text>
        <Text style={styles.emptyDesc}>先完成相册扫描，再手动启动视觉分析。经过压缩、缩放或轻微修改的相似图片可能会出现在这里。</Text>
        <Pressable onPress={onScan} style={styles.rescanButton}><ScanLine size={17} color={c.brand}/><Text style={styles.rescanText}>开始扫描</Text></Pressable>
      </View>
    </>}
    <View style={styles.infoCard}><CircleHelp size={18} color={c.secondary}/><Text style={styles.infoText}>视觉相似组来自本地感知哈希，只是画面接近的整理建议，不代表文件完全相同。请先预览、对比，再决定是否保留。</Text></View>
    <Modal visible={selectedPhoto !== null} transparent animationType="fade" onRequestClose={()=>setSelectedPhoto(null)}>
      <View style={styles.previewOverlay}>
        <View style={styles.previewHeader}>
          <View style={{flex:1}}>
            <Text style={styles.previewTitle} numberOfLines={1}>{selectedPhoto?.filename ?? "照片预览"}</Text>
            <Text style={styles.previewMeta}>{selectedPhoto? `${selectedPhoto.width} × ${selectedPhoto.height}` : ""}</Text>
          </View>
          <Pressable onPress={()=>setSelectedPhoto(null)} style={styles.previewClose}><Text style={styles.previewCloseText}>关闭</Text></Pressable>
        </View>
        {selectedPhoto?<ZoomableImage uri={selectedPhoto.uri} style={styles.previewImage}/>:null}
        <Text style={styles.previewHint}>照片预览 · 请结合原图和文件信息自行判断</Text>
      </View>
    </Modal>
    <Modal visible={compareGroupKey !== null} transparent animationType="fade" onRequestClose={() => setCompareGroupKey(null)}>
      <View style={styles.previewOverlay}>
        <View style={styles.previewHeader}>
          <View style={{flex:1}}>
            <Text style={styles.previewTitle}>相似照片 · 人工配对检查</Text>
            <Text style={styles.previewMeta}>{compareGroup ? `第 ${comparePairIndex + 1} 组相邻对比 · 共 ${Math.max(1, compareGroup.totalCount - 1)} 组` : "正在读取对比组"}</Text>
          </View>
          <Pressable onPress={() => setCompareGroupKey(null)} style={styles.previewClose}><Text style={styles.previewCloseText}>关闭</Text></Pressable>
        </View>
        {compareGroup && compareGroup.photos.length >= comparePairIndex + 2 ? <View style={styles.compareColumns}>
          {compareGroup.photos.slice(comparePairIndex, comparePairIndex + 2).map((photo, index) => <View key={photo.id} style={styles.compareItem}>
            <View style={styles.compareImage}><ZoomableImage uri={photo.uri}/></View><Pressable onPress={() => setSelectedPhoto(photo)} style={styles.zoomFullScreenButton}><Text style={styles.zoomFullScreenText}>全屏精细查看</Text></Pressable>
            <Text style={styles.compareName} numberOfLines={2}>{photo.filename}</Text>
            <Text style={styles.compareMeta}>{photo.width} × {photo.height}</Text>
            <Text style={styles.compareMeta}>{formatBytes(photo.fileSize)}</Text>
            <Pressable onPress={() => onToggleSelected(photo.id)} style={[styles.visualActionButton, selectedIds.includes(photo.id) && {backgroundColor:"#C53B45"}]}>
              <Text style={styles.visualActionText}>{selectedIds.includes(photo.id) ? "已标记待删除 · 撤销选择" : `标记${index === 0 ? "左侧" : "右侧"}为待删除`}</Text>
            </Pressable>
          </View>)}
        </View> : <Text style={styles.previewHint}>请先加载更多照片，再继续下一组对比。</Text>}
        {compareGroup ? <View style={{flexDirection:"row",gap:10,marginTop:16}}>
          <Pressable disabled={comparePairIndex === 0} onPress={() => setComparePairIndex((value) => Math.max(0,value-1))} style={[styles.visualActionButton,{flex:1,opacity:comparePairIndex===0?0.4:1}]}><Text style={styles.visualActionText}>上一组</Text></Pressable>
          <Pressable disabled={comparePairIndex + 2 >= compareGroup.totalCount} onPress={async () => {
            const nextPair = comparePairIndex + 1;
            if (nextPair + 1 >= compareGroup.photos.length && compareGroup.photos.length < compareGroup.totalCount) {
              setLoadingMoreKey(compareGroup.key);
              try { await onLoadMore(compareGroup.key); }
              catch { Alert.alert("暂时无法加载","读取下一张相似照片失败，请稍后重试。"); return; }
              finally { setLoadingMoreKey(null); }
            }
            setComparePairIndex(nextPair);
          }} style={[styles.visualActionButton,{flex:1,opacity:comparePairIndex+2>=compareGroup.totalCount?0.4:1}]}><Text style={styles.visualActionText}>{loadingMoreKey===compareGroup.key?"正在加载…":"下一组"}</Text></Pressable>
        </View> : null}
        <Text style={styles.previewHint}>点击任一照片可单独放大查看。只有你明确标记的照片才会进入待删除列表；未标记的照片默认保留。</Text>
      </View>
    </Modal>
  </ScrollView>;
}

function CategoryPage({similar, candidateGroups, exactDuplicateGroups, burstGroups, similarityGroups, visualAnalyzing, visualProgress, visualError, photoCount, scanComplete, scanning, hashing, scannedCount, hashingCount, scanError, permission, onAnalyze, onCancelAnalyze, onScan, onCancelScan, onLoadMore, onLoadMoreDuplicate}:{similar:boolean;candidateGroups:MetadataCandidateGroup[];exactDuplicateGroups:MetadataCandidateGroup[];burstGroups:BurstCandidateGroup[];similarityGroups:PerceptualCandidateGroup[];visualAnalyzing:boolean;visualProgress:number;visualError:string|null;photoCount:number|null;scanComplete:boolean;scanning:boolean;hashing:boolean;scannedCount:number;hashingCount:number;scanError:string|null;permission:string;onAnalyze:()=>void;onCancelAnalyze:()=>void;onScan:()=>void;onCancelScan:()=>void;onLoadMore:(groupKey:string)=>Promise<void>;onLoadMoreDuplicate:(groupKey:string,kind:"exact"|"candidate")=>Promise<void>}) {
  const [selectedPhoto, setSelectedPhoto] = useState<MetadataCandidatePhoto | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loadingDuplicateKey, setLoadingDuplicateKey] = useState<string | null>(null);
  useEffect(() => {
    if (scanning || hashing) setSelectedIds([]);
  }, [scanning, hashing]);
  const toggleSelected = (id:string) => setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const selectedCount = selectedIds.length;
  const confirmTrash = () => {
    if (scanning || hashing) {
      Alert.alert("扫描尚未完成", "请等待照片扫描和哈希校验结束后，再移入系统回收站。");
      return;
    }
    if (selectedIds.length === 0) return;
    const eligibleIds = new Set([
      ...exactDuplicateGroups.flatMap((group) => group.photos.map((photo) => photo.id)),
      ...(similar ? similarityGroups.flatMap((group) => group.photoIds) : [])
    ]);
    if (selectedIds.some((id) => !eligibleIds.has(id))) {
      setSelectedIds([]);
      Alert.alert("选择已过期", "扫描结果已变化，之前的选择已清空。请重新检查当前候选照片。");
      return;
    }
    const selected = new Set(selectedIds);
    const wouldRemoveEveryCopy = exactDuplicateGroups.some((group) =>
      group.photos.length === group.totalCount
      && group.totalCount > 1
      && group.photos.every((photo) => selected.has(photo.id))
    ) || (similar && similarityGroups.some((group) =>
      group.photoIds.length === group.totalCount
      && group.totalCount > 1
      && group.photoIds.every((id) => selected.has(id))
    ));
    if (wouldRemoveEveryCopy) {
      Alert.alert("请至少保留一份", "你选中了某个已确认重复组里的全部照片。请至少取消选择一张，避免把所有副本都移入回收站。");
      return;
    }
    if (!isSystemTrashAvailable()) {
      Alert.alert("当前系统暂不支持", "安全移入系统回收站需要 Android 11 或更高版本，并且需要包含 PhotoMind 原生模块的安装包。本应用不会改用永久删除。");
      return;
    }
    Alert.alert("移入系统回收站", `确定将选中的 ${selectedIds.length} 张照片移入系统回收站？系统还会显示一次确认窗口。`, [
      {text:"再检查一下", style:"cancel"},
      {text:"继续", style:"destructive", onPress:async()=>{
        try {
          const media = await getMediaUrisByIds("photo", selectedIds);
          if (media.length !== selectedIds.length) throw new Error("部分照片已不在当前索引中，请重新扫描后再选择。");
          const assetIds = media.map((item) => item.id);
          const resolvedUris = await resolveTrashMediaUris(assetIds, media.map((item) => item.uri), "photo");
          const operationId = await createPendingTrashOperation("photo", assetIds, resolvedUris);
          let result: Awaited<ReturnType<typeof moveAssetsToTrash>>;
          try {
            result = await moveAssetsToTrash(assetIds, resolvedUris);
          } catch (error) {
            // A rejected native setup call means no system confirmation result was delivered.
            // Remove only this intent; ambiguous completed requests return "unverified" instead.
            await clearPendingTrashOperation(operationId);
            throw error;
          }
          if (result.status === "trashed" || result.status === "partial") {
            const confirmedIds = result.assetIds;
            try {
              await completePendingTrashOperation(operationId, confirmedIds);
            } catch {
              Alert.alert("照片已移入回收站", `系统已确认处理 ${confirmedIds.length} 张照片，但本地索引暂时未能清理。重新扫描后应用会尝试同步。`);
              onScan();
              return;
            }
            const confirmed = new Set(confirmedIds);
            setSelectedIds((current) => current.filter((id) => !confirmed.has(id)));
            if (result.status === "partial") {
              Alert.alert("部分照片已移入回收站", `系统确认处理了 ${confirmedIds.length} 张照片，其余照片仍保留在列表中。`);
            } else {
              Alert.alert("已移入系统回收站", `系统已确认处理 ${confirmedIds.length} 张照片。你可以在设备相册的回收站中查看。`);
            }
            onScan();
          } else if (result.status === "unverified") {
            Alert.alert("暂时无法确认结果", "系统已返回操作结果，但 PhotoMind 无法核实哪些照片已进入回收站。索引和选择均予以保留，请重新扫描核对。");
            onScan();
          } else {
            await clearPendingTrashOperation(operationId);
            Alert.alert("操作已取消", "系统没有移动任何照片。");
          }
        } catch (error) {
          Alert.alert("无法移入回收站", error instanceof Error ? error.message : "请重新扫描相册后再试。");
        }
      }}
    ]);
  };
  if (similar) return <BurstPage groups={burstGroups} similarityGroups={similarityGroups} visualAnalyzing={visualAnalyzing} visualProgress={visualProgress} visualError={visualError} photoCount={photoCount} scanComplete={scanComplete} scanning={scanning} hashing={hashing} scannedCount={scannedCount} hashingCount={hashingCount} scanError={scanError} permission={permission} selectedIds={selectedIds} onToggleSelected={toggleSelected} onConfirmTrash={confirmTrash} onScan={onScan} onCancelScan={onCancelScan} onAnalyze={onAnalyze} onCancelAnalyze={onCancelAnalyze} onLoadMore={onLoadMore}/>;
  const hasResults = !similar && (candidateGroups.length > 0 || exactDuplicateGroups.length > 0);
  const hasFinishedEnumeration = scanComplete;
  return <ScrollView contentContainerStyle={styles.content}>
    <Header title={similar?"相似照片":"重复照片"} subtitle={similar?"挑选最满意的一张，整理相似与连拍照片":"先筛选疑似重复项，再进行内容校验"}/>
    <PhotoScanControl photoCount={photoCount} scanComplete={scanComplete} scanning={scanning} hashing={hashing} scannedCount={scannedCount} hashingCount={hashingCount} error={scanError} permission={permission} onScan={onScan} onCancel={onCancelScan}/>
    {hasResults ? <>
      <View style={styles.candidateIntro}>
        <View style={styles.candidateIntroIcon}><Copy size={20} color={c.brand}/></View>
        <View style={{flex:1}}>
          <Text style={styles.candidateIntroTitle}>已确认 {exactDuplicateGroups.length} 组 · 待校验 {candidateGroups.length} 组</Text>
          <Text style={styles.candidateIntroDesc}>已确认组通过 SHA-256 内容哈希；待校验组仍在等待文件读取或校验。</Text>
        </View>
      </View>
      {selectedCount>0?<View style={styles.selectionBar}>
        <View style={{flex:1}}>
          <Text style={styles.selectionTitle}>已标记 {selectedCount} 张照片</Text>
          <Text style={styles.selectionHint}>将由 Android 系统再次确认后移入回收站</Text>
        </View>
        <Pressable onPress={confirmTrash} disabled={scanning||hashing} style={[styles.trashSelectionButton,(scanning||hashing)&&{opacity:0.45}]}><Text style={styles.trashSelectionText}>移入回收站</Text></Pressable>
        <Pressable onPress={()=>setSelectedIds([])} style={styles.clearSelection}><Text style={styles.clearSelectionText}>清空</Text></Pressable>
      </View>:null}
      {exactDuplicateGroups.map((group)=><View key={group.key} style={styles.candidateCard}>
        <View style={styles.candidateHeader}>
          <View style={{flex:1}}>
            <Text style={styles.candidateTitle}>{group.totalCount} 张完全重复照片</Text>
            <Text style={styles.candidateMeta}>{group.width} × {group.height} · {formatBytes(group.fileSize)} / 张</Text>
          </View>
          <View style={styles.confirmedPill}><Text style={styles.confirmedPillText}>内容已确认</Text></View>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.candidatePhotos}>
          {group.photos.map((photo)=><View key={photo.id} style={styles.selectablePhoto}>
            <Pressable onPress={()=>setSelectedPhoto(photo)}><Image source={{uri:photo.uri}} style={styles.candidateThumb}/></Pressable>
            <Pressable onPress={()=>toggleSelected(photo.id)} style={[styles.photoSelectButton,selectedIds.includes(photo.id)&&styles.photoSelectButtonActive]}>
              <CheckCircle2 size={20} color={selectedIds.includes(photo.id)?c.brand:"#FFFFFF"} fill={selectedIds.includes(photo.id)?"#FFFFFF":"transparent"}/>
            </Pressable>
          </View>)}
        </ScrollView>
        <Text style={styles.candidateFoot}>SHA-256 内容哈希一致 · 当前预览 {group.photos.length} / {group.totalCount} 张 · 仅供检查，尚未删除</Text>
        {group.photos.length < group.totalCount?<Pressable disabled={loadingDuplicateKey===group.key} onPress={async()=>{setLoadingDuplicateKey(group.key);try{await onLoadMoreDuplicate(group.key,"exact");}catch{Alert.alert("暂时无法加载","读取更多完全重复照片失败，请稍后重试。");}finally{setLoadingDuplicateKey(null);}}} style={[styles.rescanButton,loadingDuplicateKey===group.key&&{opacity:0.55}]}><Text style={styles.rescanText}>{loadingDuplicateKey===group.key?"正在加载…":`加载更多照片（${group.totalCount-group.photos.length} 张剩余）`}</Text></Pressable>:null}
      </View>)}
      {candidateGroups.map((group)=><View key={group.key} style={styles.candidateCard}>
        <View style={styles.candidateHeader}>
          <View style={{flex:1}}>
            <Text style={styles.candidateTitle}>{group.totalCount} 张候选照片</Text>
            <Text style={styles.candidateMeta}>{group.width} × {group.height} · {formatBytes(group.fileSize)} / 张</Text>
          </View>
          <View style={styles.pendingPill}><Text style={styles.pendingPillText}>待校验</Text></View>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.candidatePhotos}>
          {group.photos.map((photo)=><View key={photo.id} style={styles.selectablePhoto}>
            <Pressable onPress={()=>setSelectedPhoto(photo)}><Image source={{uri:photo.uri}} style={styles.candidateThumb}/></Pressable>
          </View>)}
        </ScrollView>
        <Text style={styles.candidateFoot}>仅文件大小与像素尺寸相同 · 当前预览 {group.photos.length} / {group.totalCount} 张 · 内容未确认，不可作为删除依据</Text>
        {group.photos.length < group.totalCount?<Pressable disabled={loadingDuplicateKey===group.key} onPress={async()=>{setLoadingDuplicateKey(group.key);try{await onLoadMoreDuplicate(group.key,"candidate");}catch{Alert.alert("暂时无法加载","读取更多待校验照片失败，请稍后重试。");}finally{setLoadingDuplicateKey(null);}}} style={[styles.rescanButton,loadingDuplicateKey===group.key&&{opacity:0.55}]}><Text style={styles.rescanText}>{loadingDuplicateKey===group.key?"正在加载…":`加载更多候选（${group.totalCount-group.photos.length} 张剩余）`}</Text></Pressable>:null}
      </View>)}
      <Pressable onPress={onScan} style={styles.rescanButton}><ScanLine size={17} color={c.brand}/><Text style={styles.rescanText}>重新扫描相册</Text></Pressable>
      <View style={styles.infoCard}><CircleHelp size={18} color={c.secondary}/><Text style={styles.infoText}>文件大小和尺寸只能用于筛选候选；必须经过内容哈希校验才能确认完全重复。只会对你亲自标记的照片发起系统回收站请求；你还需要在 Android 系统弹窗中再次确认。</Text></View>
    </> : <>
      <View style={styles.emptyPanel}>
        <View style={styles.emptyArt}><ScanSearch size={42} color={c.brand}/><View style={styles.emptySpark}><Sparkles size={17} color="#A37AD0"/></View></View>
        <Text style={styles.emptyTitle}>{scanning||hashing?"正在整理扫描结果":photoCount===null?"尚未扫描照片":photoCount===0?"没有可访问的照片":hasFinishedEnumeration?"扫描完成，暂未发现完全重复照片":"暂时没有重复照片结果"}</Text>
        <Text style={styles.emptyDesc}>{photoCount===null?"授权访问照片后，PhotoMind 会在本机分析图片，并把识别结果分组展示在这里。":photoCount===0?"当前授权范围内没有可读取的照片。":hasFinishedEnumeration?"已检查 "+photoCount+" 张照片，没有找到内容完全相同的照片。你可以重新扫描以检查新增内容。":"扫描或内容校验尚未完成，请稍后查看。"}</Text>
        <View style={styles.steps}>
          <View style={styles.step}><View style={styles.stepNumber}><Text style={styles.stepNumberText}>1</Text></View><Text style={styles.stepText}>读取照片信息与缩略图</Text></View>
          <View style={styles.step}><View style={styles.stepNumber}><Text style={styles.stepNumberText}>2</Text></View><Text style={styles.stepText}>识别内容完全相同的照片</Text></View>
          <View style={styles.step}><View style={styles.stepNumber}><Text style={styles.stepNumberText}>3</Text></View><Text style={styles.stepText}>你检查并确认需要整理的照片</Text></View>
        </View>
        <View style={styles.localBadge}><ShieldCheck size={15} color={c.mintInk}/><Text style={styles.localBadgeText}>本地分析 · 不上传照片</Text></View>
      </View>
      <View style={styles.infoCard}><CircleHelp size={18} color={c.secondary}/><Text style={styles.infoText}>{similar?"相似照片只是整理建议，不代表内容完全相同。":"文件大小和尺寸只能用于筛选候选；只有 SHA-256 内容哈希一致的照片才会归入完全重复；待校验候选不会被当作重复项。"}</Text></View>
    </>}
    <Modal visible={selectedPhoto !== null} transparent animationType="fade" onRequestClose={()=>setSelectedPhoto(null)}>
      <View style={styles.previewOverlay}>
        <View style={styles.previewHeader}>
          <View style={{flex:1}}>
            <Text style={styles.previewTitle} numberOfLines={1}>{selectedPhoto?.filename ?? "照片预览"}</Text>
            <Text style={styles.previewMeta}>{selectedPhoto? `${selectedPhoto.width} × ${selectedPhoto.height} · ${formatBytes(selectedPhoto.fileSize)}` : ""}</Text>
          </View>
          <Pressable onPress={()=>setSelectedPhoto(null)} style={styles.previewClose}><Text style={styles.previewCloseText}>关闭</Text></Pressable>
        </View>
        {selectedPhoto?<Image source={{uri:selectedPhoto.uri}} resizeMode="contain" style={styles.previewImage}/>:null}
        <Text style={styles.previewHint}>候选照片预览 · 尚未确认是否重复</Text>
      </View>
    </Modal>
  </ScrollView>;
}


function formatDuration(seconds:number) {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2,"0")}:${String(remainder).padStart(2,"0")}`
    : `${minutes}:${String(remainder).padStart(2,"0")}`;
}

function VideoDuplicateRow({video,selected,onToggle,showThumbnail}:{video:VideoDuplicateGroup["videos"][number];selected:boolean;onToggle:()=>void;showThumbnail:boolean}) {
  const [thumbnail,setThumbnail] = useState<string | null>(null);
  useEffect(()=>{
    let active = true;
    if(showThumbnail) {
      getVideoThumbnail(video.uri)
        .then((value)=>{if(active)setThumbnail(value);})
        .catch(()=>{});
    }
    return ()=>{active=false;};
  },[video.id,video.uri,showThumbnail]);
  return <Pressable onPress={onToggle} style={styles.videoRow}>
    {thumbnail?<Image source={{uri:`data:image/jpeg;base64,${thumbnail}`}} style={styles.videoThumbnail}/>:<View style={styles.videoIcon}><Film size={23} color={c.brand}/></View>}
    <View style={{flex:1,minWidth:0}}>
      <Text style={styles.videoName} numberOfLines={1}>{video.filename}</Text>
      <Text style={styles.videoMeta}>{formatDuration(video.duration)} · {video.width} × {video.height}</Text>
      <Text style={styles.videoMeta}>{formatBytes(video.fileSize)}</Text>
    </View>
    <View style={[styles.videoSelect,selected&&styles.videoSelectActive]}>{selected?<CheckCircle2 size={18} color="#FFFFFF"/>:null}</View>
  </Pressable>;
}

function VideoDuplicatePage({videoCount, scanComplete, groups, candidateGroups, folders, folderMode, selectedFolderIds, scanning, hashing, scannedCount, hashingCount, error, permission, showThumbnails, onScan, onCancel, onRequestPermission, onLoadMore, onSetFolderMode, onToggleFolder, onRefreshFolders}:{videoCount:number|null;scanComplete:boolean;groups:VideoDuplicateGroup[];candidateGroups:{key:string;reason:string;videos:Array<{id:string;uri:string;filename:string;width:number;height:number;duration:number;fileSize:number}>}[];folders:{id:string;title:string;videoCount:number}[];folderMode:"all"|"include"|"exclude";selectedFolderIds:string[];scanning:boolean;hashing:boolean;scannedCount:number;hashingCount:number;error:string|null;permission:string;showThumbnails:boolean;onScan:()=>void;onCancel:()=>void;onRequestPermission:()=>void;onLoadMore:(groupKey:string)=>Promise<void>;onSetFolderMode:(mode:"all"|"include"|"exclude")=>void;onToggleFolder:(id:string)=>void;onRefreshFolders:()=>void}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loadingMoreKey,setLoadingMoreKey] = useState<string|null>(null);
  const [foldersExpanded,setFoldersExpanded] = useState(false);
  useEffect(() => {
    if (scanning || hashing) setSelectedIds([]);
  }, [scanning, hashing]);
  const toggle = (id:string) => setSelectedIds((current)=>current.includes(id)?current.filter((item)=>item!==id):current.concat(id));
  const confirmTrash = () => {
    if (scanning || hashing) {
      Alert.alert("扫描尚未完成", "请等待视频扫描和哈希校验结束后，再移入系统回收站。");
      return;
    }
    if (selectedIds.length === 0) return;
    const eligibleIds = new Set([
      ...groups.flatMap((group) => group.videos.map((video) => video.id)),
      ...candidateGroups.flatMap((group) => group.videos.map((video) => video.id))
    ]);
    if (selectedIds.some((id) => !eligibleIds.has(id))) {
      setSelectedIds([]);
      Alert.alert("选择已过期", "扫描结果已变化，之前的选择已清空。请重新选择当前视频候选或已确认重复组中的项目。");
      return;
    }
    const selected = new Set(selectedIds);
    const wouldRemoveEveryCopy = [
      ...groups.map((group) => group.videos),
      ...candidateGroups.map((group) => group.videos)
    ].some((items) => items.length > 1 && items.every((video) => selected.has(video.id)));
    if (wouldRemoveEveryCopy) {
      Alert.alert("请至少保留一份","你选中了某个重复组里的全部视频。请至少取消选择一个视频，避免把所有副本都移入回收站。");
      return;
    }
    if (!isSystemTrashAvailable()) {
      Alert.alert("当前系统暂不支持","安全移入系统回收站需要 Android 11 或更高版本。本应用不会改用永久删除。");
      return;
    }
    const includesUnverifiedCandidates = candidateGroups.some((group) =>
      group.videos.some((video) => selected.has(video.id))
    );
    Alert.alert("移入系统回收站",includesUnverifiedCandidates
      ? `你选择了 ${selectedIds.length} 个视频，其中可能包含仅按元数据筛出的候选。请确认已逐个打开并人工检查；这些候选并未经过内容哈希验证。继续后 Android 系统还会再次确认。`
      : `确定将选中的 ${selectedIds.length} 个已确认重复视频移入系统回收站？Android 系统还会显示一次确认窗口。`,[
      {text:"再检查一下",style:"cancel"},
      {text:"继续",style:"destructive",onPress:async()=>{
        try {
          const media = await getMediaUrisByIds("video", selectedIds);
          if (media.length !== selectedIds.length) throw new Error("部分视频已不在当前索引中，请重新扫描后再选择。");
          const assetIds = media.map((item) => item.id);
          const resolvedUris = await resolveTrashMediaUris(assetIds, media.map((item) => item.uri), "video");
          const operationId = await createPendingTrashOperation("video", assetIds, resolvedUris);
          let result: Awaited<ReturnType<typeof moveVideoAssetsToTrash>>;
          try {
            result = await moveVideoAssetsToTrash(assetIds, resolvedUris);
          } catch (error) {
            // A rejected native setup call means no system confirmation result was delivered.
            // Ambiguous completed requests return "unverified" and keep the recovery marker.
            await clearPendingTrashOperation(operationId);
            throw error;
          }
          if (result.status === "trashed" || result.status === "partial") {
            const confirmedIds = result.assetIds;
            try {
              await completePendingTrashOperation(operationId, confirmedIds);
            } catch {
              Alert.alert("视频已移入回收站",`系统已确认处理 ${confirmedIds.length} 个视频，但本地索引暂时未能清理。重新扫描后应用会同步。`);
              onScan();
              return;
            }
            const confirmed = new Set(confirmedIds);
            setSelectedIds((current)=>current.filter((id)=>!confirmed.has(id)));
            if (result.status === "partial") {
              Alert.alert("部分视频已移入回收站",`系统确认处理了 ${confirmedIds.length} 个视频，其余视频仍保留在列表中。`);
            } else {
              Alert.alert("已移入系统回收站",`系统已确认处理 ${confirmedIds.length} 个视频。`);
            }
            onScan();
          } else if (result.status === "unverified") {
            Alert.alert("暂时无法确认结果","系统已返回操作结果，但 PhotoMind 无法核实哪些视频已进入回收站。索引和选择均予以保留，请重新扫描核对。");
            onScan();
          } else {
            await clearPendingTrashOperation(operationId);
            Alert.alert("操作已取消","系统没有移动任何视频。");
          }
        } catch (e) {
          Alert.alert("无法移入回收站",e instanceof Error?e.message:"请重新扫描视频后再试。");
        }
      }}
    ]);
  };
  return <ScrollView contentContainerStyle={styles.content}>
    <Header title="重复视频" subtitle="先按元数据筛选候选 · 打开视频人工检查后再处理"/>
    <View style={styles.visualAnalysisCard}>
      <View style={styles.visualAnalysisCopy}>
        <View style={styles.candidateIntroIcon}><Film size={20} color={c.brand}/></View>
        <View style={{flex:1}}>
          <Text style={styles.candidateIntroTitle}>本地视频扫描</Text>
          <Text style={styles.candidateIntroDesc}>{hashing?`正在校验同大小视频 · 已处理 ${hashingCount} 个`:scanning?`正在读取 ${scannedCount} / ${videoCount ?? "…"} 个视频`:videoCount===null?"扫描本机可访问的视频文件":`已读取 ${videoCount} 个视频`}</Text>
        </View>
      </View>
      <Pressable onPress={scanning||hashing?onCancel:onScan} style={styles.visualActionButton}>
        <Text style={styles.visualActionText}>{scanning||hashing?"停止视频扫描":"开始视频扫描"}</Text>
      </Pressable>
      <View style={{flexDirection:"row",gap:9,marginTop:9}}>
        <Pressable onPress={onRequestPermission} style={[styles.visualActionButton,{flex:1,marginTop:0}]}>
          <Text style={styles.visualActionText}>申请 / 刷新视频权限</Text>
        </Pressable>
        <Pressable onPress={()=>Linking.openSettings().catch(()=>Alert.alert("无法打开设置","请手动进入 Android 设置 → 应用 → PhotoMind → 权限 → 视频。"))} style={[styles.visualActionButton,{flex:1,marginTop:0}]}>
          <Text style={styles.visualActionText}>打开视频权限设置</Text>
        </Pressable>
      </View>
      <Text style={styles.candidateFoot}>照片和视频权限会一起申请；状态按 Android 实际的视频读取权限单独核验。</Text>
      <Text style={styles.candidateFoot}>视频权限状态：{permission==="granted"?"已授权":permission==="limited"?"部分授权":permission==="denied"?"未授权":"尚未检查"}</Text>
      {permission==="limited"?<Text style={styles.candidateFoot}>当前是 Android 的部分媒体访问范围，只能分析系统允许访问的视频。</Text>:null}
      <View style={{marginTop:12,paddingTop:12,borderTopWidth:1,borderTopColor:c.line}}>
        <Pressable onPress={()=>setFoldersExpanded((value)=>!value)} style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}>
          <View style={{flex:1}}>
            <Text style={styles.candidateIntroTitle}>视频文件夹范围</Text>
            <Text style={styles.candidateFoot}>{folderMode==="all"?"分析全部可访问视频":folderMode==="include"?"只分析选中的文件夹":"分析全部文件夹，但排除选中的文件夹"}</Text>
          </View>
          <Text style={styles.visualActionText}>{foldersExpanded?"收起":"选择文件夹"}</Text>
        </Pressable>
        {foldersExpanded?<View style={{marginTop:10}}>
          <View style={{flexDirection:"row",gap:6}}>
            {([{id:"all",label:"全部"},{id:"include",label:"只分析选中"},{id:"exclude",label:"排除选中"}] as const).map((option)=><Pressable key={option.id} onPress={()=>onSetFolderMode(option.id)} style={{flex:1,paddingVertical:9,paddingHorizontal:5,borderRadius:10,backgroundColor:folderMode===option.id?c.brandSoft:c.surface,borderWidth:1,borderColor:folderMode===option.id?c.brand:c.line}}>
              <Text style={{fontSize:11,fontWeight:"700",textAlign:"center",color:folderMode===option.id?c.brand:c.ink}}>{option.label}</Text>
            </Pressable>)}
          </View>
          <View style={{flexDirection:"row",justifyContent:"space-between",alignItems:"center",marginTop:12,marginBottom:4}}>
            <Text style={styles.candidateMeta}>本机视频文件夹 · {folders.length} 个</Text>
            <Pressable onPress={onRefreshFolders}><Text style={styles.visualActionText}>刷新列表</Text></Pressable>
          </View>
          {folderMode==="all"?<Text style={styles.candidateFoot}>当前扫描全部视频。切换为“只分析选中”或“排除选中”后，可勾选具体文件夹。</Text>:folders.length===0?<Text style={styles.candidateFoot}>尚未读取到文件夹，请先授权视频权限并刷新列表。</Text>:folders.map((folder)=><View key={folder.id} style={{flexDirection:"row",alignItems:"center",paddingVertical:8,borderTopWidth:1,borderTopColor:c.line}}>
            <View style={{flex:1}}>
              <Text style={styles.videoName}>{folder.title}</Text>
              <Text style={styles.videoMeta}>{folder.videoCount} 个视频</Text>
            </View>
            <Switch value={selectedFolderIds.includes(folder.id)} onValueChange={()=>onToggleFolder(folder.id)} trackColor={{false:"#D8DDE5",true:c.brandSoft}} thumbColor={selectedFolderIds.includes(folder.id)?c.brand:"#FFFFFF"}/>
          </View>)}
          {folderMode!=="all"?<Text style={styles.candidateFoot}>文件夹筛选会应用于下一次扫描，设置会保存在本机。切换范围后重新扫描即可更新结果。</Text>:null}
        </View>:null}
      </View>
      {error?<Text style={styles.errorNote}>{error}</Text>:null}
    </View>
    {selectedIds.length>0?<View style={styles.selectionBar}>
      <View style={{flex:1}}><Text style={styles.selectionTitle}>已选择 {selectedIds.length} 个视频</Text><Text style={styles.selectionHint}>候选不是重复结论；移入前需人工检查并通过系统确认</Text></View>
      <Pressable onPress={confirmTrash} disabled={scanning||hashing} style={[styles.trashSelectionButton,(scanning||hashing)&&{opacity:0.45}]}><Text style={styles.trashSelectionText}>移入回收站</Text></Pressable>
      <Pressable onPress={()=>setSelectedIds([])} style={styles.clearSelection}><Text style={styles.clearSelectionText}>清空</Text></Pressable>
    </View>:null}
    {candidateGroups.length>0?<View style={styles.candidateCard}>
      <View style={styles.candidateHeader}>
        <View style={{flex:1}}><Text style={styles.candidateTitle}>待人工检查的视频候选</Text><Text style={styles.candidateMeta}>按文件大小、文件名、时长和分辨率初步分组；不是重复结论</Text></View>
      </View>
      {candidateGroups.map((group)=><View key={group.key} style={{paddingVertical:10,borderTopWidth:1,borderTopColor:c.line}}>
        <Text style={styles.candidateTitle}>{group.reason} · {group.videos.length} 个候选</Text>
        {group.videos.map((video)=><View key={video.id} style={styles.videoRow}>
          <View style={styles.videoIcon}><Film size={20} color={c.brand}/></View>
          <View style={{flex:1,minWidth:0}}>
            <Text style={styles.videoName} numberOfLines={1}>{video.filename}</Text>
            <Text style={styles.videoMeta}>{formatDuration(video.duration)} · {video.width} × {video.height}</Text>
            <Text style={styles.videoMeta}>{formatBytes(video.fileSize)}</Text>
            <Pressable onPress={()=>openVideoExternally(video.uri).catch((error)=>Alert.alert("无法播放视频",error instanceof Error?error.message:"请确认手机已安装可播放该视频格式的播放器。"))} style={{alignSelf:"flex-start",paddingTop:7}}>
              <Text style={styles.visualActionText}>打开视频检查</Text>
            </Pressable>
          </View>
          <Pressable onPress={()=>toggle(video.id)} style={[styles.videoSelect,selectedIds.includes(video.id)&&styles.videoSelectActive]}>
            {selectedIds.includes(video.id)?<CheckCircle2 size={18} color="#FFFFFF"/>:null}
          </Pressable>
        </View>)}
      </View>)}
    </View>:null}
    {groups.length>0?groups.map((group,groupIndex)=><View key={group.key} style={styles.candidateCard}>
      <View style={styles.candidateHeader}>
        <View style={{flex:1}}><Text style={styles.candidateTitle}>{group.totalCount} 个完全重复视频</Text><Text style={styles.candidateMeta}>{formatBytes(group.fileSize)} / 个 · SHA-256 内容一致</Text></View>
        <View style={styles.confirmedPill}><Text style={styles.confirmedPillText}>内容已确认</Text></View>
      </View>
      {group.videos.map((video,videoIndex)=><VideoDuplicateRow key={video.id} video={video} showThumbnail={showThumbnails&&groupIndex<24&&videoIndex===0} selected={selectedIds.includes(video.id)} onToggle={()=>toggle(video.id)}/>) }
      {group.videos.length<group.totalCount?<Pressable disabled={loadingMoreKey===group.key} onPress={async()=>{setLoadingMoreKey(group.key);try{await onLoadMore(group.key);}catch{Alert.alert("暂时无法加载","读取更多重复视频失败，请稍后重试。");}finally{setLoadingMoreKey(null);}}} style={[styles.visualActionButton,loadingMoreKey===group.key&&{opacity:0.55}]}><Text style={styles.visualActionText}>{loadingMoreKey===group.key?"正在加载…":`加载更多视频（剩余 ${group.totalCount-group.videos.length} 个）`}</Text></Pressable>:null}
      <Text style={styles.candidateFoot}>只有你明确勾选的视频才会进入待处理列表。候选不是重复结论；请先逐个打开检查，并至少保留每组中的一份。</Text>
    </View>):<View style={styles.emptyPanel}>
      <View style={styles.emptyArt}><Film size={42} color={c.brand}/></View>
      <Text style={styles.emptyTitle}>{scanning||hashing?"正在扫描视频":videoCount===null?"尚未扫描视频":videoCount===0?"没有可访问的视频":scanComplete?"扫描完成，暂未发现明显候选":"上次扫描尚未完成，可重新扫描"}</Text>
      <Text style={styles.emptyDesc}>{videoCount===0?"当前授权范围内没有可读取的视频。":"当前以文件大小、文件名、时长和分辨率筛选候选。候选只是人工检查线索，不代表内容相同。"}</Text>
    </View>}
    <View style={styles.infoCard}><ShieldCheck size={18} color={c.mintInk}/><Text style={styles.infoText}>视频扫描和元数据索引均在本机进行，且与照片扫描分开。候选不会自动认定重复或删除；只有你人工检查、明确选择并确认后，才会请求 Android 系统回收站。</Text></View>
  </ScrollView>;
}

function SettingsPage({showRecentPhotos,showVideoThumbnails,onToggleRecentPhotos,onToggleVideoThumbnails,onScanPhotos,onScanVideos,onOpenVideoSettings,onAnalyzeSimilarity}:{showRecentPhotos:boolean;showVideoThumbnails:boolean;onToggleRecentPhotos:(value:boolean)=>void;onToggleVideoThumbnails:(value:boolean)=>void;onScanPhotos:()=>void;onScanVideos:()=>void;onOpenVideoSettings:()=>void;onAnalyzeSimilarity:()=>void}) {
  const rows=[
    ["扫描范围","照片与视频分别扫描，互不混合。请使用下方快捷操作启动扫描。"],
    ["隐私保护","所有扫描、哈希和视觉分析均在本机完成，不上传媒体。"],
    ["删除保护","仅允许手动选择已确认的完全重复项，并由 Android 系统再次确认。此安全保护不可关闭。"],
    ["关于 PhotoMind","版本 1.0.0 · Android 本地相册整理"]
  ];
  return <ScrollView contentContainerStyle={styles.content}>
    <Header title="设置" subtitle="可执行操作与应用安全规则"/>
    <Text style={styles.sectionTitle}>显示偏好</Text>
    <View style={styles.settingsCard}>
      <View style={styles.settingRow}>
        <View style={{flex:1}}><Text style={styles.settingTitle}>首页显示最近照片</Text><Text style={styles.settingDesc}>在首页展示最多六张本地照片预览，不影响扫描或索引。</Text></View>
        <Switch value={showRecentPhotos} onValueChange={onToggleRecentPhotos} trackColor={{false:"#D8DDE5",true:c.brandSoft}} thumbColor={showRecentPhotos?c.brand:"#FFFFFF"}/>
      </View>
      <View style={[styles.settingRow,{borderBottomWidth:0}]}>
        <View style={{flex:1}}><Text style={styles.settingTitle}>显示视频缩略图</Text><Text style={styles.settingDesc}>在重复视频列表中加载代表性视频画面，关闭后只显示文件信息。</Text></View>
        <Switch value={showVideoThumbnails} onValueChange={onToggleVideoThumbnails} trackColor={{false:"#D8DDE5",true:c.brandSoft}} thumbColor={showVideoThumbnails?c.brand:"#FFFFFF"}/>
      </View>
    </View>
    <Text style={[styles.sectionTitle,{marginTop:20}]}>快捷操作</Text>
    <Text style={styles.settingDesc}>这些按钮会直接进入对应功能并启动任务，不再只是展示说明。</Text>
    <View style={{marginTop:14}}>
      <ActionCard icon={<Images size={21} color={c.brand}/>} title="扫描照片" desc="读取照片并查找内容完全相同的文件" count="立即开始" color={c.brandSoft} onPress={onScanPhotos}/>
      <ActionCard icon={<Film size={21} color={c.brand}/>} title="扫描视频" desc="独立读取视频并查找完全重复文件" count="立即开始" color={c.mint} onPress={onScanVideos}/>
      <ActionCard icon={<ShieldCheck size={21} color={c.brand}/>} title="视频权限设置" desc="查看 Android 照片与视频媒体权限" count="打开设置" color={c.brandSoft} onPress={onOpenVideoSettings}/>
      <ActionCard icon={<Sparkles size={21} color={c.brand}/>} title="视觉相似分析" desc="手动分析画面接近的照片，不会自动删除" count="手动启动" color={c.brandSoft} onPress={onAnalyzeSimilarity}/>
    </View>
    <Text style={[styles.sectionTitle,{marginTop:18,marginBottom:12}]}>固定安全规则</Text>
    <View style={styles.settingsCard}>{rows.map((item,i)=><View key={item[0]} style={[styles.settingRow,i===rows.length-1&&{borderBottomWidth:0}]}>
      <View style={{flex:1}}><Text style={styles.settingTitle}>{item[0]}</Text><Text style={styles.settingDesc}>{item[1]}</Text></View>
    </View>)}</View>
    <View style={styles.privacyLarge}><ShieldCheck size={24} color={c.mintInk}/><Text style={styles.privacyLargeTitle}>你的照片始终由你掌控</Text><Text style={styles.privacyLargeDesc}>不上传、不自动删除。所有清理操作都需要你亲自选择和确认。</Text></View>
  </ScrollView>;
}

export default function App() {
  const [tab,setTab]=useState<Tab>("首页");
  const [showRecentPhotos,setShowRecentPhotos]=useState(true);
  const [showVideoThumbnails,setShowVideoThumbnails]=useState(true);
  const library = usePhotoLibrary();
  const videoLibrary = useVideoLibrary();
  useEffect(()=>{
    let active=true;
    Promise.all([getAppSetting("home_recent_photos"),getAppSetting("video_thumbnails")]).then(([recent,thumbnails])=>{
      if(!active)return;
      if(recent!==null)setShowRecentPhotos(recent);
      if(thumbnails!==null)setShowVideoThumbnails(thumbnails);
    }).catch(()=>{});
    return ()=>{active=false;};
  },[]);
  const savePreference=async(key:"home_recent_photos"|"video_thumbnails",value:boolean,setter:(value:boolean)=>void)=>{
    try{await setAppSetting(key,value);setter(value);}
    catch{Alert.alert("设置未能保存","本机设置数据库暂时不可用，请稍后重试。");}
  };
  const tabs: {name:Tab;icon:React.ReactNode}[]=[
    {name:"首页",icon:<Images size={20}/>},
    {name:"重复照片",icon:<Copy size={20}/>},
    {name:"相似照片",icon:<Sparkles size={20}/>},
    {name:"重复视频",icon:<Film size={20}/>},
    {name:"设置",icon:<Settings2 size={20}/>}
  ];
  return <SafeAreaView style={styles.safe} edges={["top","left","right"]}>
    <StatusBar barStyle="dark-content" backgroundColor={c.background}/>
    <View style={{flex:1}}>
      {tab==="首页"?<Home navigate={setTab} onScanVideos={videoLibrary.scan} videoScanning={videoLibrary.scanning} photoCount={library.totalCount} videoCount={videoLibrary.totalCount} videoDuplicateGroupCount={videoLibrary.duplicateGroups.length} candidateGroupCount={library.candidateGroups.length} exactDuplicateGroupCount={library.exactDuplicateGroups.length} similarityGroupCount={library.similarityGroups.length} hashing={library.hashing} hashingCount={library.hashingCount} photos={library.photos} scanning={library.scanning} scannedCount={library.scannedCount} error={library.error} permission={library.permission} showRecentPhotos={showRecentPhotos} onScan={library.scan} onCancel={library.cancelScan}/>:tab==="重复照片"?<CategoryPage similar={false} candidateGroups={library.candidateGroups} exactDuplicateGroups={library.exactDuplicateGroups} burstGroups={[]} similarityGroups={[]} visualAnalyzing={false} visualProgress={0} visualError={null} onLoadMore={library.loadMoreSimilarityPhotos} onLoadMoreDuplicate={library.loadMoreDuplicatePhotos} onAnalyze={()=>{}} onCancelAnalyze={()=>{}} photoCount={library.totalCount} scanComplete={library.scanComplete} scanning={library.scanning} hashing={library.hashing} scannedCount={library.scannedCount} hashingCount={library.hashingCount} scanError={library.error} permission={library.permission} onScan={library.scan} onCancelScan={library.cancelScan}/>:tab==="相似照片"?<CategoryPage similar={true} candidateGroups={[]} exactDuplicateGroups={[]} burstGroups={[]} similarityGroups={library.similarityGroups} visualAnalyzing={library.visualAnalyzing} visualProgress={library.visualProgress} visualError={library.visualError} onLoadMore={library.loadMoreSimilarityPhotos} onLoadMoreDuplicate={library.loadMoreDuplicatePhotos} onAnalyze={library.analyzeVisualSimilarity} onCancelAnalyze={library.cancelVisualAnalysis} photoCount={library.totalCount} scanComplete={library.scanComplete} scanning={library.scanning} hashing={library.hashing} scannedCount={library.scannedCount} hashingCount={library.hashingCount} scanError={library.error} permission={library.permission} onScan={library.scan} onCancelScan={library.cancelScan}/>:tab==="重复视频"?<VideoDuplicatePage videoCount={videoLibrary.totalCount} scanComplete={videoLibrary.scanComplete} groups={videoLibrary.duplicateGroups} candidateGroups={videoLibrary.candidateGroups} folders={videoLibrary.folders} folderMode={videoLibrary.folderMode} selectedFolderIds={videoLibrary.selectedFolderIds} scanning={videoLibrary.scanning} hashing={videoLibrary.hashing} scannedCount={videoLibrary.scannedCount} hashingCount={videoLibrary.hashingCount} error={videoLibrary.error} permission={videoLibrary.permission} showThumbnails={showVideoThumbnails} onScan={videoLibrary.scan} onCancel={videoLibrary.cancelScan} onRequestPermission={videoLibrary.requestPermission} onLoadMore={videoLibrary.loadMoreDuplicateVideos} onSetFolderMode={videoLibrary.setFolderMode} onToggleFolder={videoLibrary.toggleFolder} onRefreshFolders={()=>videoLibrary.refreshFolders().catch(()=>Alert.alert("无法读取文件夹","请先授予视频访问权限，再刷新文件夹列表。"))}/>:<SettingsPage showRecentPhotos={showRecentPhotos} showVideoThumbnails={showVideoThumbnails} onToggleRecentPhotos={(value)=>savePreference("home_recent_photos",value,setShowRecentPhotos)} onToggleVideoThumbnails={(value)=>savePreference("video_thumbnails",value,setShowVideoThumbnails)} onScanPhotos={()=>{setTab("重复照片");if(!library.scanning)library.scan();}} onScanVideos={()=>{setTab("重复视频");if(!videoLibrary.scanning)videoLibrary.scan();}} onOpenVideoSettings={()=>Linking.openSettings().catch(()=>Alert.alert("无法打开设置","请手动进入 Android 设置 → 应用 → PhotoMind → 权限 → 视频。"))} onAnalyzeSimilarity={()=>{setTab("相似照片");if(!library.visualAnalyzing)library.analyzeVisualSimilarity();}}/>}
    </View>
    <View style={styles.tabBar}>{tabs.map(t=><Pressable key={t.name} onPress={()=>setTab(t.name)} style={styles.tabItem}>
      <View style={[styles.tabIcon,tab===t.name&&styles.tabIconActive]}>{React.cloneElement(t.icon as React.ReactElement<{color?: string}>,{color:tab===t.name?c.brand:c.muted})}</View>
      <Text style={[styles.tabText,tab===t.name&&styles.tabTextActive]}>{t.name}</Text>
    </Pressable>)}</View>
  </SafeAreaView>;
}

const styles=StyleSheet.create({
  safe:{flex:1,backgroundColor:c.background},
  content:{paddingHorizontal:20,paddingTop:16,paddingBottom:30},
  header:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",marginBottom:22},
  eyebrow:{fontSize:10,fontWeight:"800",letterSpacing:1.35,color:c.brand,marginBottom:7},
  title:{fontSize:27,fontWeight:"800",letterSpacing:-.7,color:c.ink},
  subtitle:{fontSize:13,color:c.secondary,marginTop:6},
  avatar:{width:44,height:44,borderRadius:16,backgroundColor:"#E9ECFF",alignItems:"center",justifyContent:"center"},
  hero:{borderRadius:26,padding:22,overflow:"hidden",marginBottom:26,minHeight:218},
  heroTop:{flexDirection:"row",justifyContent:"space-between",alignItems:"center"},
  heroTag:{flexDirection:"row",alignItems:"center",gap:6,backgroundColor:"rgba(255,255,255,.17)",paddingHorizontal:10,paddingVertical:7,borderRadius:20},
  heroTagText:{fontSize:11,color:"#FFFFFF",fontWeight:"600"},
  heroTitle:{fontSize:23,fontWeight:"800",color:"#FFFFFF",marginTop:23,letterSpacing:-.4},
  heroDesc:{fontSize:12,color:"#E9ECFF",marginTop:8,lineHeight:19,maxWidth:260},
  heroBottom:{flexDirection:"row",justifyContent:"space-between",alignItems:"flex-end",marginTop:22},
  heroSmall:{fontSize:10,color:"#E1E6FF"},
  heroTime:{fontSize:14,color:"#FFFFFF",fontWeight:"700",marginTop:4},
  scanButton:{backgroundColor:"#FFFFFF",borderRadius:14,paddingHorizontal:14,paddingVertical:11,flexDirection:"row",alignItems:"center",gap:6},
  scanButtonText:{fontSize:12,fontWeight:"800",color:c.brand},
  progressTrack:{height:4,backgroundColor:"rgba(255,255,255,.25)",borderRadius:5,marginTop:16,overflow:"hidden"},
  progressFill:{height:4,backgroundColor:"#FFFFFF",borderRadius:5},
  permissionNote:{fontSize:11,color:c.secondary,lineHeight:17,marginTop:10,paddingHorizontal:3},
  heroOrbOne:{position:"absolute",width:150,height:150,borderRadius:100,borderWidth:1,borderColor:"rgba(255,255,255,.12)",right:-55,top:40},
  heroOrbTwo:{position:"absolute",width:95,height:95,borderRadius:60,backgroundColor:"rgba(255,255,255,.06)",right:18,top:82},
  sectionHeading:{flexDirection:"row",justifyContent:"space-between",alignItems:"center",marginBottom:13},
  sectionTitle:{fontSize:17,fontWeight:"800",color:c.ink},
  sectionHint:{fontSize:11,color:c.muted},
  metricsCard:{backgroundColor:c.surface,borderRadius:20,paddingVertical:17,flexDirection:"row",alignItems:"center",justifyContent:"space-around",marginBottom:26,borderWidth:1,borderColor:"#EEF0F4"},
  metric:{alignItems:"center",flex:1},
  metricIcon:{width:36,height:36,borderRadius:13,alignItems:"center",justifyContent:"center",marginBottom:9},
  metricValue:{fontSize:19,fontWeight:"800",color:c.ink},
  metricLabel:{fontSize:10,color:c.secondary,marginTop:4},
  metricDivider:{height:45,width:1,backgroundColor:c.line},
  actionCard:{backgroundColor:c.surface,borderRadius:19,padding:14,flexDirection:"row",alignItems:"center",marginBottom:10,borderWidth:1,borderColor:"#EEF0F4"},
  actionIcon:{width:46,height:46,borderRadius:15,alignItems:"center",justifyContent:"center",marginRight:13},
  actionTitle:{fontSize:14,fontWeight:"800",color:c.ink},
  actionDesc:{fontSize:11,color:c.secondary,marginTop:5},
  actionRight:{alignItems:"flex-end",gap:7},
  actionCount:{fontSize:10,color:c.muted,fontWeight:"600"},
  privacyNote:{flexDirection:"row",alignItems:"center",gap:9,backgroundColor:"#EAF6F0",padding:13,borderRadius:15,marginTop:9},
  privacyText:{fontSize:11,color:"#47745F",flex:1,lineHeight:17},
  demoNote:{fontSize:10,color:c.muted,textAlign:"center",marginTop:15},
  errorNote:{fontSize:11,color:c.roseInk,marginTop:12,lineHeight:17},
  photoGrid:{flexDirection:"row",flexWrap:"wrap",gap:7,marginTop:8},
  photoThumb:{width:"31.5%",height:105,borderRadius:13,backgroundColor:c.surfaceMuted},
  visualAnalysisCard:{backgroundColor:c.surface,borderRadius:19,padding:14,marginBottom:15,borderWidth:1,borderColor:"#E6E9F4"},
  visualAnalysisCopy:{flexDirection:"row",alignItems:"center",gap:12},
  visualActionButton:{backgroundColor:c.brandSoft,borderRadius:13,alignItems:"center",paddingVertical:11,marginTop:12},
  visualActionText:{fontSize:12,fontWeight:"800",color:c.brand},
  candidateIntro:{flexDirection:"row",alignItems:"center",gap:12,backgroundColor:c.brandSoft,borderRadius:18,padding:15,marginBottom:15},
  candidateIntroIcon:{width:42,height:42,borderRadius:14,backgroundColor:"#FFFFFF",alignItems:"center",justifyContent:"center"},
  candidateIntroTitle:{fontSize:14,fontWeight:"800",color:c.ink},
  candidateIntroDesc:{fontSize:11,color:c.secondary,lineHeight:17,marginTop:4},
  candidateCard:{backgroundColor:c.surface,borderRadius:19,padding:14,marginBottom:12,borderWidth:1,borderColor:"#EEF0F4"},
  videoRow:{flexDirection:"row",alignItems:"center",gap:11,paddingVertical:11,borderTopWidth:1,borderTopColor:c.line},
  videoIcon:{width:68,height:58,borderRadius:12,backgroundColor:c.brandSoft,alignItems:"center",justifyContent:"center"},
  videoThumbnail:{width:68,height:58,borderRadius:12,backgroundColor:c.surfaceMuted},
  videoName:{fontSize:12,fontWeight:"800",color:c.ink},
  videoMeta:{fontSize:10,color:c.secondary,marginTop:4},
  videoSelect:{width:25,height:25,borderRadius:13,borderWidth:1.5,borderColor:c.muted,alignItems:"center",justifyContent:"center"},
  videoSelectActive:{backgroundColor:c.brand,borderColor:c.brand},
  candidateHeader:{flexDirection:"row",alignItems:"center",marginBottom:12},
  candidateTitle:{fontSize:14,fontWeight:"800",color:c.ink},
  candidateMeta:{fontSize:11,color:c.secondary,marginTop:4},
  compareButton:{alignSelf:"flex-start",paddingHorizontal:12,paddingVertical:8,borderRadius:11,backgroundColor:c.brandSoft,marginBottom:11},
  compareButtonText:{fontSize:11,fontWeight:"800",color:c.brand},
  confirmedPill:{backgroundColor:c.mint,borderRadius:20,paddingHorizontal:10,paddingVertical:6},
  confirmedPillText:{fontSize:10,fontWeight:"800",color:c.mintInk},
  pendingPill:{backgroundColor:c.amber,borderRadius:20,paddingHorizontal:10,paddingVertical:6},
  pendingPillText:{fontSize:10,fontWeight:"800",color:c.amberInk},
  candidatePhotos:{flexDirection:"row",gap:7,paddingRight:2},
  selectablePhoto:{width:112,flex:0,position:"relative"},
  photoSelectButton:{position:"absolute",top:6,right:6,width:28,height:28,borderRadius:14,backgroundColor:"rgba(20,25,35,.48)",alignItems:"center",justifyContent:"center",borderWidth:1,borderColor:"rgba(255,255,255,.8)"},
  photoSelectButtonActive:{backgroundColor:c.brand,borderColor:c.brand},
  selectionBar:{flexDirection:"row",alignItems:"center",backgroundColor:"#EEF1FF",borderRadius:16,padding:13,marginBottom:13},
  selectionTitle:{fontSize:13,fontWeight:"800",color:c.brand},
  selectionHint:{fontSize:10,color:c.secondary,marginTop:4},
  clearSelection:{paddingHorizontal:13,paddingVertical:8,borderRadius:11,backgroundColor:"#FFFFFF"},
  trashSelectionButton:{paddingHorizontal:12,paddingVertical:9,borderRadius:11,backgroundColor:"#FCE8E8",marginRight:7},
  trashSelectionText:{fontSize:11,fontWeight:"800",color:"#B42318"},
  clearSelectionText:{fontSize:11,fontWeight:"700",color:c.brand},
  candidateThumb:{flex:1,height:104,borderRadius:11,backgroundColor:c.surfaceMuted},
  candidateFoot:{fontSize:10,color:c.muted,marginTop:10},
  previewOverlay:{flex:1,backgroundColor:"rgba(10,15,25,.96)",paddingTop:54,paddingHorizontal:18,paddingBottom:30},
  previewHeader:{flexDirection:"row",alignItems:"center",gap:12},
  previewTitle:{fontSize:14,fontWeight:"800",color:"#FFFFFF"},
  previewMeta:{fontSize:11,color:"#C3CAD5",marginTop:4},
  previewClose:{paddingHorizontal:14,paddingVertical:9,borderRadius:12,backgroundColor:"rgba(255,255,255,.15)"},
  previewCloseText:{fontSize:12,color:"#FFFFFF",fontWeight:"700"},
  previewImage:{flex:1,width:"100%",marginTop:18},
  previewHint:{fontSize:11,color:"#C3CAD5",textAlign:"center",marginTop:12},
  zoomContainer:{flex:1,width:"100%",alignItems:"center",justifyContent:"center",minHeight:180},
  zoomViewport:{flex:1,width:"100%",minHeight:160,overflow:"hidden",alignItems:"center",justifyContent:"center"},
  zoomImage:{width:"100%",height:"100%"},
  zoomControls:{flexDirection:"row",alignItems:"center",justifyContent:"center",gap:12,marginTop:8},
  zoomControl:{width:38,height:34,borderRadius:10,backgroundColor:"rgba(255,255,255,.16)",alignItems:"center",justifyContent:"center"},
  zoomReset:{paddingHorizontal:13,height:34,borderRadius:10,backgroundColor:"rgba(255,255,255,.16)",alignItems:"center",justifyContent:"center"},
  zoomControlText:{fontSize:16,color:"#FFFFFF",fontWeight:"800"},
  zoomHint:{fontSize:9,color:"#C3CAD5",textAlign:"center",marginTop:6,marginBottom:4},
  zoomError:{fontSize:11,color:"#FFFFFF",textAlign:"center",padding:16},
  zoomFullScreenButton:{paddingVertical:6,paddingHorizontal:10,marginTop:5,borderRadius:9,backgroundColor:"rgba(255,255,255,.14)"},
  zoomFullScreenText:{fontSize:10,color:"#FFFFFF",fontWeight:"700"},
  compareColumns:{flex:1,flexDirection:"row",gap:10,marginTop:18,alignItems:"center"},
  compareItem:{flex:1,minWidth:0,alignItems:"center",justifyContent:"center"},
  compareImage:{width:"100%",height:300},
  compareName:{fontSize:11,color:"#FFFFFF",fontWeight:"700",textAlign:"center",marginTop:10},
  compareMeta:{fontSize:10,color:"#C3CAD5",textAlign:"center",marginTop:4},
  rescanButton:{flexDirection:"row",alignItems:"center",justifyContent:"center",gap:8,padding:14,borderRadius:15,backgroundColor:c.brandSoft,marginTop:4,marginBottom:14},
  rescanText:{fontSize:12,fontWeight:"800",color:c.brand},
  emptyPanel:{backgroundColor:c.surface,borderRadius:25,padding:22,alignItems:"center",borderWidth:1,borderColor:"#EEF0F4"},
  emptyArt:{width:94,height:94,borderRadius:30,backgroundColor:c.brandSoft,alignItems:"center",justifyContent:"center",marginTop:12,marginBottom:21},
  emptySpark:{position:"absolute",right:9,top:8,width:29,height:29,borderRadius:12,backgroundColor:"#FFFFFF",alignItems:"center",justifyContent:"center"},
  emptyTitle:{fontSize:19,fontWeight:"800",color:c.ink},
  emptyDesc:{fontSize:12,color:c.secondary,lineHeight:20,textAlign:"center",marginTop:9,maxWidth:280},
  steps:{width:"100%",backgroundColor:"#F7F8FA",borderRadius:17,padding:15,marginTop:22,gap:16},
  step:{flexDirection:"row",alignItems:"center",gap:11},
  stepNumber:{width:25,height:25,borderRadius:9,backgroundColor:c.brandSoft,alignItems:"center",justifyContent:"center"},
  stepNumberText:{fontSize:11,fontWeight:"800",color:c.brand},
  stepText:{fontSize:12,color:c.ink,fontWeight:"600"},
  localBadge:{flexDirection:"row",alignItems:"center",gap:7,marginTop:19,backgroundColor:"#EAF6F0",paddingHorizontal:13,paddingVertical:9,borderRadius:30},
  localBadgeText:{fontSize:11,color:c.mintInk,fontWeight:"700"},
  infoCard:{flexDirection:"row",gap:10,alignItems:"center",backgroundColor:"#EEF1F6",borderRadius:15,padding:14,marginTop:14},
  infoText:{fontSize:11,color:c.secondary,flex:1,lineHeight:17},
  settingsCard:{backgroundColor:c.surface,borderRadius:20,paddingHorizontal:17,borderWidth:1,borderColor:"#EEF0F4"},
  settingRow:{paddingVertical:17,borderBottomWidth:1,borderBottomColor:c.line,flexDirection:"row",alignItems:"center"},
  settingTitle:{fontSize:13,fontWeight:"700",color:c.ink},
  settingDesc:{fontSize:11,color:c.secondary,marginTop:5},
  privacyLarge:{marginTop:17,backgroundColor:"#EAF6F0",borderRadius:20,padding:19},
  privacyLargeTitle:{fontSize:15,fontWeight:"800",color:"#285F48",marginTop:12},
  privacyLargeDesc:{fontSize:12,color:"#47745F",lineHeight:19,marginTop:6},
  tabBar:{flexDirection:"row",backgroundColor:c.surface,borderTopWidth:1,borderTopColor:c.line,paddingTop:9,paddingBottom:8,paddingHorizontal:7},
  tabItem:{flex:1,alignItems:"center",gap:4},
  tabIcon:{width:48,height:29,borderRadius:15,alignItems:"center",justifyContent:"center"},
  tabIconActive:{backgroundColor:c.brandSoft},
  tabText:{fontSize:10,color:c.muted,fontWeight:"600"},
  tabTextActive:{color:c.brand,fontWeight:"800"}
});