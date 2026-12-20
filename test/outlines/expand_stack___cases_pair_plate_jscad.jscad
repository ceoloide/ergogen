function pair_in_extrude_1_outline_fn(){
    return new CSG.Path2D([[-2,6],[4,6]]).appendArc([5,7],{"radius":1,"clockwise":false,"large":false}).appendPoint([5,13]).appendArc([4,14],{"radius":1,"clockwise":false,"large":false}).appendPoint([-2,14]).appendArc([-3,13],{"radius":1,"clockwise":false,"large":false}).appendPoint([-3,7]).appendArc([-2,6],{"radius":1,"clockwise":false,"large":false}).close().innerToCAG()
.union(
    new CSG.Path2D([[-3,-4],[3,-4]]).appendArc([4,-3],{"radius":1,"clockwise":false,"large":false}).appendPoint([4,3]).appendArc([3,4],{"radius":1,"clockwise":false,"large":false}).appendPoint([-3,4]).appendArc([-4,3],{"radius":1,"clockwise":false,"large":false}).appendPoint([-4,-3]).appendArc([-3,-4],{"radius":1,"clockwise":false,"large":false}).close().innerToCAG()
).extrude({ offset: [0, 0, 1] });
}




                function pair_plate_case_fn() {
                    

                // creating part 0 of case pair_plate
                let pair_plate__part_0 = pair_in_extrude_1_outline_fn();

                // make sure that rotations are relative
                let pair_plate__part_0_bounds = pair_plate__part_0.getBounds();
                let pair_plate__part_0_x = pair_plate__part_0_bounds[0].x + (pair_plate__part_0_bounds[1].x - pair_plate__part_0_bounds[0].x) / 2
                let pair_plate__part_0_y = pair_plate__part_0_bounds[0].y + (pair_plate__part_0_bounds[1].y - pair_plate__part_0_bounds[0].y) / 2
                pair_plate__part_0 = translate([-pair_plate__part_0_x, -pair_plate__part_0_y, 0], pair_plate__part_0);
                pair_plate__part_0 = rotate([0,0,0], pair_plate__part_0);
                pair_plate__part_0 = translate([pair_plate__part_0_x, pair_plate__part_0_y, 0], pair_plate__part_0);

                pair_plate__part_0 = translate([0,0,0], pair_plate__part_0);
                let result = pair_plate__part_0;
                
            
                    return result;
                }
            
            
        
            function main() {
                return pair_plate_case_fn();
            }

        