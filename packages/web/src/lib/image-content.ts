import {useEffect,useState} from "react";
import {conversations} from "./api";
import {hostedPage} from "./hosted-scope";
import {imageContentUrl} from "./image-draft";
/** Blob URLs are scoped to a mounted authorized reader; never persisted or accepted from metadata. */
export function useImageContent(conversationId:string,attachmentId?:string){
  const key=`${conversationId}:${attachmentId??""}`;
  const [content,setContent]=useState<{key:string;url?:string}>();
  useEffect(()=>{
    if(!hostedPage()||!attachmentId)return;
    const controller=new AbortController();let blob:string|undefined;
    void conversations.readAttachmentContent(conversationId,attachmentId,controller.signal).then(value=>{
      if(controller.signal.aborted)return;
      blob=URL.createObjectURL(new Blob([value.bytes as BlobPart],{type:value.mimeType}));setContent({key,url:blob});
    }).catch(()=>{if(!controller.signal.aborted)setContent({key});});
    return()=>{controller.abort();if(blob)URL.revokeObjectURL(blob);};
  },[conversationId,attachmentId]);
  const remote=Boolean(hostedPage());
  return {src:remote?content?.key===key?content.url:undefined:attachmentId?imageContentUrl(conversationId,attachmentId):undefined,
    pending:remote&&Boolean(attachmentId)&&content?.key!==key};
}
