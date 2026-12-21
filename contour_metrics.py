"""March integer contours on a closed triangle mesh, without a UV seam."""
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components


def contours(v, f, phase, limit, adjacency=None, cap=256):
    # Half-open intervals give shared edges the same tie-breaking rule.
    p = np.asarray(phase, dtype=float)
    result = p.copy()
    faces = f[np.ptp(np.floor(p)[f], axis=1) > 0]
    low = np.floor(p[faces].min(1)).astype(int) + 1
    high = np.floor(p[faces].max(1)).astype(int)
    count = tiny = removed = 0
    total = turning = 0.
    for level in range(int(low.min()), int(high.max())+1) if len(low) else ():
        tri = faces[(low <= level) & (high >= level)]
        if not len(tri):
            continue
        above = p[tri] >= level
        single = (above == (above.sum(1) == 1)[:, None]).argmax(1)
        row = np.arange(len(tri))
        # Two edges incident to the vertex on the odd side.
        i = np.repeat(tri[row, single], 2)
        j = tri[row[:, None], (single[:, None] + [1, 2]) % 3].ravel()
        a, b = np.minimum(i, j), np.maximum(i, j)
        keys, ids, degrees = np.unique(a.astype(np.int64)*len(v)+b,
                                       return_inverse=True, return_counts=True)
        if (degrees != 2).any():
            raise ValueError('Contours require closed two-manifold edges')
        a, b = np.divmod(keys, len(v))
        edge = v[b]-v[a]
        pts = v[a]+edge*((level-p[a])/(p[b]-p[a]))[:, None]
        u, w = ids.reshape(-1, 2).T
        seg = pts[w]-pts[u]
        length = np.linalg.norm(seg, axis=1)
        graph = coo_matrix((np.ones(len(u)), (u, w)), shape=(len(a),)*2)
        n, label = connected_components(graph, directed=False)
        sizes = np.bincount(label[u], length)
        count += n
        total += length.sum()
        # Unfold adjacent faces around their common edge. Straight continuation
        # has opposite tangential components for the two outgoing segments.
        tangent = edge/np.linalg.norm(edge, axis=1)[:, None]
        direction = seg/np.maximum(length[:, None], 1e-14)
        dot = lambda x,y: np.einsum('ij,ij->i', x,y)
        angles = np.bincount(u, np.arcsin(dot(direction,tangent[u]).clip(-1,1)), minlength=len(a))
        angles -= np.bincount(w, np.arcsin(dot(direction,tangent[w]).clip(-1,1)), minlength=len(a))
        turning += abs(angles).sum()
        small = np.flatnonzero(sizes < limit)
        tiny += len(small)
        if adjacency is None or not len(small):
            continue
        first = np.full(n, len(a))
        np.minimum.at(first, label, np.arange(len(a)))
        for component in small:
            start = first[component]
            for root in (a[start], b[start]):
                side = p[root] >= level
                stack, seen = [root], {root}
                while stack and len(seen) <= cap:
                    k = stack.pop()
                    for x in adjacency.indices[adjacency.indptr[k]:adjacency.indptr[k+1]]:
                        if x not in seen and (p[x] >= level) == side:
                            stack.append(x)
                            seen.add(x)
                if len(seen) > cap:
                    continue
                cluster = np.array(list(seen))
                if np.max(abs(p[cluster]-level)) > .35:
                    continue
                # Skip regions with additional boundaries.
                neighbors = adjacency[cluster].indices
                ncut = np.count_nonzero((p[neighbors] >= level) != side)
                if ncut != np.bincount(label, minlength=n)[component]:
                    continue
                result[cluster] = level + (-.07 if side else .07)
                removed += 1
                break
    return result, dict(loops=int(count), tiny=int(tiny), filled=int(removed),
                        length=float(total), turnPerLength=float(turning/max(total,1e-15)))
