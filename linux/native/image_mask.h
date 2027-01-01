/* Bounded destination-in for renderer-owned nested mask images only.
 * CSS's isolation canvas may be ceil-sized while its destination box is
 * fractional. Admit only that full-source near-unit mapping, no crop,
 * arbitrary scale, external image, filter, or non-translation transform.
 */
#ifndef AURORA_NATIVE_IMAGE_MASK_H
#define AURORA_NATIVE_IMAGE_MASK_H
static gboolean mask_geometry(cairo_t*cr,JsonObject*o){
    const char*names[]={"x","y","width","height","canvasWidth","canvasHeight","sourceX","sourceY","sourceWidth","sourceHeight","alpha"};
    double v[G_N_ELEMENTS(names)];for(gsize i=0;i<G_N_ELEMENTS(names);i++)if(!blur_number(json_object_get_member(o,names[i]),&v[i]))return FALSE;
    const double x=v[0],y=v[1],w=v[2],h=v[3],cw=v[4],ch=v[5];
    JsonNode*child=json_object_get_member(o,"commands"),*tr=json_object_get_member(o,"transform"),*composite=json_object_get_member(o,"compositeOperation");
    if(tr){if(!JSON_NODE_HOLDS_ARRAY(tr))return FALSE;JsonArray*a=json_node_get_array(tr);if(json_array_get_length(a)!=6)return FALSE;
        for(guint i=0;i<6;i++){double q;if(!blur_number(json_array_get_element(a,i),&q))return FALSE;}}
    if(!composite||!JSON_NODE_HOLDS_VALUE(composite)||json_node_get_value_type(composite)!=G_TYPE_STRING||strcmp(json_node_get_string(composite),"destination-in"))return FALSE;
    cairo_matrix_t m;cairo_get_matrix(cr,&m);
    return child&&JSON_NODE_HOLDS_ARRAY(child)&&!json_object_has_member(o,"imageId")&&!json_object_has_member(o,"canvasFilter")&&
        w>=1&&h>=1&&cw>=1&&ch>=1&&cw<=2048&&ch<=2048&&cw==ceil(w)&&ch==ceil(h)&&
        v[6]==0&&v[7]==0&&v[8]==cw&&v[9]==ch&&v[10]>=0&&v[10]<=1&&
        floor(x)==x&&floor(y)==y&&m.xx==1&&m.yy==1&&m.xy==0&&m.yx==0&&floor(m.x0)==m.x0&&floor(m.y0)==m.y0;
}
static gboolean draw_destination_in(cairo_t*cr,JsonObject*o,cairo_surface_t*img,uint64_t*pixels){
    const double x=num(o,"x",0),y=num(o,"y",0),w=num(o,"width",0),h=num(o,"height",0);
    const int cw=(int)num(o,"canvasWidth",0),ch=(int)num(o,"canvasHeight",0);
    if(cairo_surface_get_type(img)!=CAIRO_SURFACE_TYPE_IMAGE||cairo_surface_status(img)!=CAIRO_STATUS_SUCCESS||
        cairo_image_surface_get_width(img)!=cw||cairo_image_surface_get_height(img)!=ch)return FALSE;
    uint64_t area=(uint64_t)cw*ch;if(!area||area>*pixels)return FALSE;
    /* Account for one transient alpha mask using the existing surface budget.
     * First rasterize the source image's true coverage (including fractional
     * ceil-raster edge and smoothing) and global alpha into transparent A8.
     * Then destination-in is unbounded by that image rect: transparent
     * source outside the mask clears destination inside the existing clip.
     */
    *pixels-=area;
    cairo_surface_t*mask=cairo_image_surface_create(CAIRO_FORMAT_A8,cw,ch);
    if(cairo_surface_status(mask)!=CAIRO_STATUS_SUCCESS){cairo_surface_destroy(mask);return FALSE;}
    cairo_t*mc=cairo_create(mask);
    /* Axis-aligned Canvas drawImage fills the destination pixel centers;
     * no extra antialiased shape edge. Clamp image samples at the source
     * bounds within that rectangle, rather than leaking transparent pixels
     * from outside the source on fractional ceil-sized scaling. */
    cairo_set_antialias(mc,CAIRO_ANTIALIAS_NONE);cairo_rectangle(mc,0,0,w,h);cairo_clip(mc);
    cairo_scale(mc,w/cw,h/ch);cairo_set_source_surface(mc,img,0,0);
    cairo_pattern_set_filter(cairo_get_source(mc),json_object_has_member(o,"imageSmoothingEnabled")&&!boolean(o,"imageSmoothingEnabled")?CAIRO_FILTER_NEAREST:CAIRO_FILTER_BILINEAR);
    cairo_pattern_set_extend(cairo_get_source(mc),CAIRO_EXTEND_PAD);
    cairo_paint_with_alpha(mc,num(o,"alpha",1));gboolean ok=cairo_status(mc)==CAIRO_STATUS_SUCCESS;
    cairo_destroy(mc);
    if(ok){
        cairo_set_operator(cr,CAIRO_OPERATOR_DEST_IN);cairo_set_source_surface(cr,mask,x,y);
        cairo_pattern_set_filter(cairo_get_source(cr),CAIRO_FILTER_NEAREST);cairo_pattern_set_extend(cairo_get_source(cr),CAIRO_EXTEND_NONE);
        cairo_paint(cr);ok=cairo_status(cr)==CAIRO_STATUS_SUCCESS;
    }
    cairo_surface_destroy(mask);return ok;
}
#endif
